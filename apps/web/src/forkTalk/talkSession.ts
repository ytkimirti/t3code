import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { TalkVoiceChange } from "@t3tools/contracts/forkTalk";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Option from "effect/Option";
import { useSyncExternalStore } from "react";

import { newMessageId, newThreadId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { localSpeech } from "../speech/forkTranscribe";
import { isForkDictating } from "../speech/forkVoiceStatus";
import { readProjects, readThreadShell, readThreadShells } from "../state/entities";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSession } from "../state/session";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import type { SidebarThreadSummary } from "../types";
import { Speaker } from "./speaker";
import { startTalkAnnouncer } from "./talkAnnouncer";
import {
  createClipPlayer,
  loadSpeechDetector,
  type OpenMicrophone,
  openTalkMicrophone,
  playTone,
  prepareTalkVoice,
  synthesizeClip,
} from "./talkAudio";
import { TalkEngine, type TalkStatus } from "./talkEngine";
import { useUiStateStore } from "../uiStateStore";
import { TalkJobs } from "./talkJobs";
import { changeTalkSettings, loadTalkSettings, saveTalkSettings } from "./talkSettings";
import { firstSentence } from "./talkText";
import { findTalkProject, latestTalkThread, ReplyReader, talkMessage } from "./talkThread";
import { readyVoice, RECORDED } from "./talkVoice";
import { serveVoiceRequests } from "./talkVoiceRequests";

const ACTIVE_KEY = "t3code:fork-talk:active";
const JOBS_KEY = "t3code:fork-talk:jobs";
const LOCK = "t3-fork-talk";
/** An app update or reload in the middle of a conversation picks it up again. */
const RESUME_WITHIN_MS = 15 * 60_000;
const CONNECT_TIMEOUT_MS = 30_000;
const MICROPHONE_RETRY_MS = 1_500;
/** Used when the Talk project has no model of its own. */
const DEFAULT_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-5-6",
  options: [{ id: "effort", value: "medium" }],
};

export type TalkProblem = "elsewhere" | "microphone" | "speech" | "project" | null;

export interface TalkView {
  readonly status: TalkStatus;
  readonly downloading: boolean;
  readonly problem: TalkProblem;
  readonly heard: string;
  readonly thread: ScopedThreadRef | null;
  /** This session opened `thread`, rather than going on with an earlier one. */
  readonly opened: boolean;
}

const OFF: TalkView = {
  status: "off",
  downloading: false,
  problem: null,
  heard: "",
  thread: null,
  opened: false,
};

let view = OFF;
let session: TalkSession | null = null;
const listeners = new Set<() => void>();

function publish(next: TalkView) {
  if ((Object.keys(next) as (keyof TalkView)[]).every((key) => next[key] === view[key])) return;
  view = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const readTalk = () => view;
export const useTalk = () => useSyncExternalStore(subscribe, readTalk);

/** Whether Talk is reading this thread out, so a notification would say it twice. */
export const isTalkThreadSpoken = (environmentId: string, threadId: string) =>
  view.status !== "off" &&
  view.status !== "asleep" &&
  view.thread?.threadId === threadId &&
  view.thread.environmentId === environmentId;

function startTalk() {
  if (session) return;
  session = new TalkSession();
  void session.start();
}

export function stopTalk() {
  session?.close(null);
}

export function toggleTalk() {
  if (session) stopTalk();
  else startTalk();
}

/** Stops listening until "wake up" or another press, and back. */
export function toggleTalkSleep() {
  session?.toggleSleep();
}

export function resumeTalk() {
  const at = Number(localStorage.getItem(ACTIVE_KEY));
  if (at && Date.now() - at < RESUME_WITHIN_MS) startTalk();
}

/** The thread to show for the conversation, on or off. */
export const readTalkThread = (): ScopedThreadRef | null => view.thread ?? currentTalkThread();

const talkThreads = () => {
  const project = findTalkProject(readProjects());
  if (!project) return [];
  return readThreadShells().filter(
    (thread) => thread.environmentId === project.environmentId && thread.projectId === project.id,
  );
};

function currentTalkThread() {
  const thread = latestTalkThread(talkThreads());
  return thread && scopeThreadRef(thread.environmentId, thread.id);
}

class TalkSession {
  private readonly closed = new AbortController();
  private engine: TalkEngine | null = null;
  private speaker: Speaker | null = null;
  private settings = loadTalkSettings();
  private readonly audio = new Audio();
  private microphone: OpenMicrophone | null = null;
  private thread: ScopedThreadRef | null = null;
  private replies = new ReplyReader(false);
  private unfollow = () => {};
  /** The thread this session opened, which can be in use before the thread list has it. */
  private opened: ScopedThreadRef | null = null;
  /** The next message opens a new thread. */
  private fresh = false;
  private sending: Promise<unknown> = Promise.resolve();
  private awaiting: MessageId | null = null;
  private failedRun: string | null | undefined;
  private readonly jobs = new TalkJobs({
    load: () => localStorage.getItem(JOBS_KEY),
    save: (jobs) => localStorage.setItem(JOBS_KEY, jobs),
    find: readThreadShell,
    now: Date.now,
  });
  /** The job list this conversation's agent has, so it is only sent again when it changed. */
  private briefed = "";
  private lastHold = 0;

  async start() {
    const { signal } = this.closed;
    publish({ ...OFF, status: "starting" });
    if (!(await this.lock())) return this.close("elsewhere");
    let connection: () => PreparedConnection;
    try {
      connection = await this.connect();
      signal.throwIfAborted();
      const scorer = await loadSpeechDetector();
      signal.throwIfAborted();
      this.engine = this.createEngine(scorer, connection);
    } catch (error) {
      return this.fail("speech", error);
    }
    try {
      await this.listen();
    } catch (error) {
      return this.fail("microphone", error);
    }
    if (signal.aborted) return;
    const engine = this.engine;
    const beat = () => localStorage.setItem(ACTIVE_KEY, String(Date.now()));
    beat();
    const heartbeat = window.setInterval(beat, 30_000);
    const stopAnnouncer = startTalkAnnouncer(appAtomRegistry, {
      isTalkThread: (thread: SidebarThreadSummary) =>
        talkThreads().some(
          (own) => own.id === thread.id && own.environmentId === thread.environmentId,
        ),
      announce: (notice) => engine.announce(notice),
      missed: (thread, ref) =>
        this.jobs.missed(
          thread,
          ref,
          useUiStateStore.getState().threadLastVisitedAtById[scopedThreadKey(ref)],
        ),
      toldResult: (ref, runId, said) => this.jobs.toldResult(ref, runId, said),
      toldRequest: (ref, requestId) => this.jobs.toldRequest(ref, requestId),
      decide: async (ref, requestId, approved) => {
        const result = await runAtomCommand(appAtomRegistry, threadEnvironment.respondToApproval, {
          environmentId: ref.environmentId,
          input: { threadId: ref.threadId, requestId, decision: approved ? "accept" : "decline" },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      },
    });
    const stopDevices = this.followDevices();
    signal.addEventListener("abort", () => {
      window.clearInterval(heartbeat);
      localStorage.removeItem(ACTIVE_KEY);
      stopAnnouncer();
      stopDevices();
    });
    this.tone("listen");
    localSpeech(connection()).prewarm();
    this.follow(currentTalkThread(), false);
    this.refresh();
    if (!findTalkProject(readProjects())) {
      publish({ ...view, problem: "project" });
      engine.fail("I need a project called Talk to work in. Please make one.");
    }
    await readyVoice(
      this.speaker!,
      {
        prepare: async (onDownload) => prepareTalkVoice(connection(), signal, onDownload),
        onDownloading: (downloading) => publish({ ...view, downloading }),
        onError: (error) => console.error("[talk] voice", error),
      },
      signal,
    );
  }

  close(problem: TalkProblem) {
    if (session === this) session = null;
    this.closed.abort();
    this.unfollow();
    this.engine?.stop();
    if (this.microphone) {
      const { close, context } = this.microphone;
      this.microphone = null;
      playTone(context, "sleep");
      window.setTimeout(close, 300);
    }
    publish({ ...OFF, problem });
  }

  toggleSleep() {
    if (this.engine?.asleep) this.engine.wake();
    else this.engine?.sleep();
  }

  private fail(problem: TalkProblem, error: unknown) {
    if (this.closed.signal.aborted) return;
    console.error("[talk]", problem, error);
    this.close(problem);
  }

  /** Two windows talking at once would answer each other. */
  private lock(): Promise<boolean> {
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    this.closed.signal.addEventListener("abort", () => release());
    return new Promise((resolve) => {
      if (!navigator.locks) return resolve(true);
      void navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        return lock === null ? undefined : held;
      });
    });
  }

  /** This computer's own environment, which runs the speech models. */
  private async connect(): Promise<() => PreparedConnection> {
    const until = Date.now() + CONNECT_TIMEOUT_MS;
    for (;;) {
      const id = appAtomRegistry.get(primaryEnvironmentIdAtom);
      if (id !== null) {
        const atom = environmentSession.preparedConnectionValueAtom(id);
        const read = () => Option.getOrNull(appAtomRegistry.get(atom));
        const release = appAtomRegistry.subscribe(atom, () => {});
        if (read() !== null) {
          this.closed.signal.addEventListener("abort", release);
          return () => {
            const prepared = read();
            if (prepared === null) throw new Error("This computer's environment is offline.");
            return prepared;
          };
        }
        release();
      }
      this.closed.signal.throwIfAborted();
      if (Date.now() > until) throw new Error("This computer's environment did not connect.");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  private createEngine(
    scorer: Awaited<ReturnType<typeof loadSpeechDetector>>,
    connection: () => PreparedConnection,
  ) {
    const speaker = new Speaker(
      {
        player: createClipPlayer(this.audio),
        synthesize: async (text, signal) =>
          synthesizeClip(connection(), text, this.settings.voice, signal),
        release: (url) => URL.revokeObjectURL(url),
        onChange: () => this.refresh(),
        onError: (error, repeated) => {
          console.error("[talk] voice", error);
          // Silence would go unexplained, but once is enough.
          if (!repeated) speaker.sayRecorded(RECORDED.failed.text, RECORDED.failed.url);
        },
      },
      this.settings.speed,
    );
    this.audio.volume = this.settings.volume / 100;
    this.speaker = speaker;
    return new TalkEngine(scorer, {
      speaker,
      transcribe: async (audio, signal) => localSpeech(connection()).transcribe(audio, signal),
      tone: (tone) => this.tone(tone),
      send: (text, notes) => {
        const sent = this.sending.then(() => this.send(text, notes));
        this.sending = sent.catch(() => undefined);
        return sent;
      },
      cancelTurn: () => this.cancelTurn(),
      newConversation: () => {
        this.fresh = true;
        this.follow(null, false);
      },
      jobs: () => this.jobs.spoken(),
      dropReplies: () => this.replies.drop(),
      saveRate: (speed) => void this.changeVoice({ speed }),
      dictating: isForkDictating,
      end: () => this.close(null),
      onChange: () => this.refresh(),
    });
  }

  /** From a spoken command or the agent's tool. */
  private changeVoice(change: TalkVoiceChange) {
    const before = this.settings;
    this.settings = changeTalkSettings(before, change);
    saveTalkSettings(this.settings);
    this.speaker?.setRate(this.settings.speed);
    this.audio.volume = this.settings.volume / 100;
    if (this.settings.voice !== before.voice) this.speaker?.revoice();
    return this.settings;
  }

  private tone(tone: Parameters<typeof playTone>[1]) {
    if (this.microphone) playTone(this.microphone.context, tone);
  }

  private refresh() {
    if (!this.engine || !this.microphone) return;
    const { status, heard } = this.engine;
    const { thread } = this;
    publish({ ...view, status, heard, thread, opened: thread !== null && thread === this.opened });
  }

  private async listen() {
    const microphone = await openTalkMicrophone({
      onAudio: (chunk) => {
        this.engine?.hear(chunk);
        this.holdUpdates();
      },
      onLost: () => void this.reopen(),
    });
    if (this.closed.signal.aborted) return microphone.close();
    this.microphone?.close();
    this.microphone = microphone;
  }

  /** A headset that comes or goes must not end a conversation nobody is looking at. */
  private async reopen() {
    while (!this.closed.signal.aborted) {
      try {
        await this.listen();
        publish({ ...view, problem: view.problem === "microphone" ? null : view.problem });
        return;
      } catch (error) {
        if (view.problem !== "microphone") {
          publish({ ...view, problem: "microphone" });
          this.engine?.fail("I lost the microphone.", error);
        }
        await new Promise((resolve) => setTimeout(resolve, MICROPHONE_RETRY_MS));
      }
    }
  }

  private followDevices() {
    let timer: number | undefined;
    const changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void this.reopen(), 1_000);
    };
    navigator.mediaDevices.addEventListener("devicechange", changed);
    return () => {
      window.clearTimeout(timer);
      navigator.mediaDevices.removeEventListener("devicechange", changed);
    };
  }

  /** The Mac app waits with updates while this event keeps coming. */
  private holdUpdates() {
    const { status } = view;
    if (status === "listening" || status === "asleep" || Date.now() - this.lastHold < 5_000) return;
    this.lastHold = Date.now();
    window.dispatchEvent(new Event("fork:activity"));
  }

  private follow(ref: ScopedThreadRef | null, fresh: boolean) {
    this.unfollow();
    this.unfollow = () => {};
    this.thread = ref;
    this.briefed = "";
    this.awaiting = null;
    this.failedRun = fresh ? null : undefined;
    this.replies = new ReplyReader(fresh);
    if (!ref) return this.refresh();
    const atom = environmentThreadDetails.stateAtom(ref);
    const read = () => {
      const projection = Option.getOrNull(appAtomRegistry.get(atom).data);
      if (projection && this.thread === ref) this.update(projection);
    };
    const unread = appAtomRegistry.subscribe(atom, read);
    const unserve = serveVoiceRequests(ref, (change) => this.changeVoice(change));
    this.unfollow = () => {
      unread();
      unserve();
    };
    read();
    this.refresh();
  }

  private update({ visibleTurnItems, runs }: OrchestrationV2ThreadProjection) {
    const { engine } = this;
    if (!engine) return;
    if (this.thread) this.jobs.track(visibleTurnItems, this.thread.environmentId);
    for (const { id, text } of this.replies.read(visibleTurnItems)) engine.reply(text, id);
    const running = runs.some((run) => run.completedAt === null);
    const answered = runs.some(
      (run) => run.userMessageId === this.awaiting && run.completedAt !== null,
    );
    if (running || answered) this.awaiting = null;
    // Between sending and the run it starts, nothing runs yet but the user is waiting.
    if (running) engine.setWorking(true);
    else if (this.awaiting === null) engine.setWorking(false);
    const failed = runs.findLast((run) => run.status === "failed")?.id ?? null;
    if (this.failedRun !== undefined && failed !== null && failed !== this.failedRun) {
      const reason = this.thread && readThreadShell(this.thread)?.runtime?.lastError;
      engine.fail(`The agent stopped with an error. ${firstSentence(reason ?? "")}`);
    }
    this.failedRun = failed;
  }

  private async send(words: string, notes: ReadonlyArray<string>) {
    // Archiving or deleting the thread by hand ends that conversation.
    const shell = this.thread && readThreadShell(this.thread);
    const gone = shell ? shell.archivedAt !== null : this.thread !== this.opened;
    if (this.thread && gone) this.follow(null, false);
    if (!this.thread && !this.fresh) this.follow(currentTalkThread(), false);
    const project = findTalkProject(readProjects());
    if (!project) throw new Error('No project is titled "Talk".');
    const createdAt = new Date().toISOString();
    const jobs = this.jobs.brief();
    const text = talkMessage(words, notes, jobs === this.briefed ? "" : jobs);
    const message = { messageId: newMessageId(), role: "user" as const, text, attachments: [] };
    const ref = this.thread ?? scopeThreadRef(project.environmentId, newThreadId());
    const modelSelection = project.defaultModelSelection ?? DEFAULT_MODEL;
    const creating = this.thread === null;
    if (creating) {
      this.opened = ref;
      this.follow(ref, true);
    }
    this.awaiting = message.messageId;
    const result = await runAtomCommand(appAtomRegistry, threadEnvironment.startTurn, {
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        message,
        createdAt,
        runtimeMode: (creating ? null : readThreadShell(ref)?.runtimeMode) ?? "full-access",
        interactionMode: "default",
        ...(creating
          ? {
              modelSelection,
              bootstrap: {
                createThread: {
                  projectId: project.id,
                  // oxlint-disable-next-line t3code/no-untranslated-copy -- a thread title, stored as data
                  title: `Talk ${createdAt.slice(0, 10)}`,
                  modelSelection,
                  runtimeMode: "full-access" as const,
                  interactionMode: "default" as const,
                  branch: null,
                  worktreePath: null,
                  createdAt,
                },
              },
            }
          : // Speech that goes on after a pause joins the turn it started.
            { dispatchMode: "steer" as const }),
      },
    });
    if (result._tag === "Failure") {
      this.awaiting = null;
      if (creating) this.follow(null, false);
      throw squashAtomCommandFailure(result);
    }
    this.fresh = false;
    this.briefed = jobs;
  }

  private async cancelTurn() {
    if (!this.thread) return;
    this.replies.drop();
    const result = await runAtomCommand(appAtomRegistry, threadEnvironment.interruptTurn, {
      environmentId: this.thread.environmentId,
      input: { threadId: this.thread.threadId },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  }
}
