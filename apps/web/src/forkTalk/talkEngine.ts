import type { Speaker } from "./speaker";
import { SpeechTracker, type SpeechScorer } from "./speechTracker";
import {
  clampRate,
  hasWords,
  isEcho,
  looksUnfinished,
  talkCommand,
  type TalkCommand,
} from "./talkText";

export type TalkStatus =
  | "off"
  | "starting"
  | "listening"
  | "hearing"
  | "working"
  | "speaking"
  | "asleep";

export type TalkTone = "listen" | "sent" | "working" | "sleep" | "error";

export interface TalkNotice {
  readonly title: string;
  readonly text: string;
  /** What to tell the agent with the user's next words, so "tell it yes" has a target. */
  readonly note: string;
  /** Set when a permission is waiting. Agents may not grant one, so the user's word does. */
  readonly decide?: (approved: boolean) => Promise<void>;
  /** A question or permission: false once it was answered elsewhere. */
  readonly waiting?: () => boolean;
  /** The user is hearing it now. */
  readonly onSaid?: () => void;
}

export interface TalkPorts {
  readonly speaker: Speaker;
  readonly transcribe: (audio: Float32Array, signal: AbortSignal) => Promise<string>;
  readonly tone: (tone: TalkTone) => void;
  /** Delivers to the conversation, joining the running turn if there is one. */
  readonly send: (text: string, notes: ReadonlyArray<string>) => Promise<void>;
  /** Stops the running turn. */
  readonly cancelTurn: () => Promise<void>;
  readonly newConversation: () => void;
  /** How the user's jobs stand, or null when there are none. */
  readonly jobs: () => string | null;
  /** The user cut the reply off: the rest of it is stale. */
  readonly dropReplies: () => void;
  readonly saveRate: (rate: number) => void;
  /** Dictation into the app owns the microphone's words while it records. */
  readonly dictating: () => boolean;
  readonly end: () => void;
  readonly onChange: () => void;
}

/** Quiet before transcribing; a transcript is thrown away when the user goes on. */
const DRAFT_AFTER_MS = 600;
/**
 * Quiet that ends a turn. In the owner's own recordings most long pauses come after a complete
 * sentence, so no pause is safe: an early send is made harmless by joining the running turn.
 */
const SEND_AFTER_MS = 1_200;
const SEND_UNFINISHED_AFTER_MS = 2_500;
/** Longer speech is transcribed piece by piece at its pauses, so the last piece is quick. */
const SEGMENT_MS = 12_000;
/** Speech without one pause for this long is a radio, not a person. */
const MAX_SEGMENT_MS = 5 * 60_000;
/** Asleep, only something as short as "wake up" is worth transcribing. */
const WAKE_MAX_MS = 4_000;
const NOTICE_QUIET_MS = 1_000;
/** News from another thread lets the answer to what the user just said come first. */
const ANSWER_FIRST_MS = 8_000;
/** After a question, what the user says next must be able to mean only that question. */
const QUESTION_MS = 10_000;
const WORKING_TONE_MS = 10_000;
const MAX_NOTES = 20;
/** More results than this at once are summed up. */
const MAX_SEPARATE = 3;

interface Draft {
  /** `voicedMs` when it was taken; more speech since makes it stale. */
  readonly voicedMs: number;
  readonly abort: AbortController;
  text: string | null;
}

/** The turn-taking of a spoken conversation. Microphone audio drives it: `hear` is its clock. */
export class TalkEngine {
  private readonly ports: TalkPorts;
  private readonly tracker: SpeechTracker;
  private draft: Draft | null = null;
  /** Transcribed pieces of an utterance still going on. */
  private committed = "";
  /** The utterance started while the voice had something to say. */
  private interrupting = false;
  private working = false;
  private workingMs = 0;
  private notices: TalkNotice[] = [];
  private notes: string[] = [];
  private unsent = "";
  /** Permissions read out and not answered yet. The user's word goes to the last one. */
  private approvals: TalkNotice[] = [];
  /** Quiet still to pass before news from other threads: for an answer, and after a question. */
  private answerMs = 0;
  private questionMs = 0;
  asleep = false;
  /** The user's last words, for the screen. */
  heard = "";

  constructor(scorer: SpeechScorer, ports: TalkPorts) {
    this.ports = ports;
    this.tracker = new SpeechTracker(scorer);
  }

  get status(): TalkStatus {
    if (this.asleep) return "asleep";
    if (this.tracker.active || this.committed) return "hearing";
    if (this.ports.speaker.busy) return "speaking";
    return this.working ? "working" : "listening";
  }

  setWorking(working: boolean) {
    if (this.working === working) return;
    this.working = working;
    this.workingMs = 0;
    if (!working) this.answerMs = 0;
    this.ports.onChange();
  }

  /** Speaks the next piece of a message in the conversation. */
  reply(text: string, messageId: string) {
    if (this.asleep) return;
    this.questionMs = /\?["'”’)*_]*\s*$/.test(text) ? QUESTION_MS : 0;
    if (this.working) this.answerMs = ANSWER_FIRST_MS;
    this.ports.speaker.say(text, { part: messageId });
  }

  /** Something from outside the conversation, said when nobody is talking. */
  announce(notice: TalkNotice) {
    this.notices.push(notice);
  }

  hear(chunk: Float32Array) {
    if (this.ports.dictating()) {
      this.dismiss();
      return;
    }
    const before = this.status;
    const wasActive = this.tracker.active;
    this.tracker.overVoice = this.ports.speaker.busy;
    this.tracker.push(chunk);
    if (this.tracker.active && !wasActive && !this.asleep) {
      this.interrupting ||= this.ports.speaker.busy;
      this.ports.speaker.pause();
    }
    this.step();
    this.waitQuietly(chunk.length / 16);
    if (this.status !== before) this.ports.onChange();
  }

  /** Forgets the utterance in progress and lets the voice go on. */
  private dismiss() {
    if (!this.tracker.active && !this.committed && !this.draft) return;
    this.clearUtterance();
    this.interrupting = false;
    this.ports.speaker.resume();
    this.ports.onChange();
  }

  private clearUtterance() {
    this.draft?.abort.abort();
    this.draft = null;
    this.committed = "";
    this.tracker.clear();
  }

  private step() {
    const { tracker } = this;
    if (!tracker.active) {
      if (this.committed && this.quietEnough(this.committed)) this.submit(this.committed);
      return;
    }
    if (this.draft && this.draft.voicedMs !== tracker.voicedMs) {
      this.draft.abort.abort();
      this.draft = null;
    }
    if (!this.draft) {
      if (tracker.audioMs > MAX_SEGMENT_MS) this.dismiss();
      // A long stretch without the usual pause is cut at a shorter one.
      else if (tracker.quietMs >= (tracker.audioMs > 2 * SEGMENT_MS ? 320 : DRAFT_AFTER_MS))
        this.takeDraft();
      return;
    }
    if (this.draft.text !== null) this.decide(this.draft.text);
  }

  private quietEnough(text: string) {
    return (
      this.tracker.quietMs >= (looksUnfinished(text) ? SEND_UNFINISHED_AFTER_MS : SEND_AFTER_MS)
    );
  }

  private takeDraft() {
    if (this.asleep && this.tracker.audioMs > WAKE_MAX_MS) {
      this.dismiss();
      return;
    }
    const draft: Draft = {
      voicedMs: this.tracker.voicedMs,
      abort: new AbortController(),
      text: null,
    };
    this.draft = draft;
    this.ports.transcribe(this.tracker.audio(), draft.abort.signal).then(
      (text) => {
        if (this.draft !== draft) return;
        draft.text = text.trim();
        this.step();
        this.ports.onChange();
      },
      (error: unknown) => {
        if (this.draft !== draft) return;
        this.dismiss();
        if (!this.asleep) this.fail("I heard you, but could not transcribe it.", error);
      },
    );
  }

  private decide(text: string) {
    if (this.asleep) {
      const wake = talkCommand(text)?.type === "wake";
      this.dismiss();
      if (wake) this.wake();
      return;
    }
    if (!this.committed) {
      if (!hasWords(text) || (this.interrupting && isEcho(text, this.ports.speaker.recentText))) {
        this.dismiss();
        return;
      }
      const command = talkCommand(text);
      if (command && this.obey(command)) return;
    }
    const whole = hasWords(text) ? `${this.committed} ${text}`.trim() : this.committed;
    if (this.quietEnough(whole)) this.submit(whole);
    else if (this.tracker.audioMs >= SEGMENT_MS) {
      this.clearUtterance();
      this.committed = whole;
    }
  }

  private submit(text: string) {
    this.endInterruption();
    this.heard = text;
    this.answerMs = ANSWER_FIRST_MS;
    this.questionMs = 0;
    this.ports.tone("sent");
    const notes = this.notes;
    this.notes = [];
    const whole = `${this.unsent} ${text}`.trim();
    this.unsent = "";
    this.deliver(whole, notes);
    this.ports.onChange();
  }

  private deliver(text: string, notes: ReadonlyArray<string>) {
    this.setWorking(true);
    this.ports.send(text, notes).catch((error: unknown) => {
      this.unsent = `${text} ${this.unsent}`.trim();
      this.notes = [...notes, ...this.notes];
      this.setWorking(false);
      this.fail("That did not go through. Say try again.", error);
    });
  }

  /** The user has taken the floor: what the voice still had to say is dropped. */
  private endInterruption() {
    this.clearUtterance();
    if (this.interrupting) {
      this.ports.speaker.stop();
      this.ports.dropReplies();
    }
    this.interrupting = false;
    this.ports.speaker.resume();
  }

  /** Runs a command; false when it means nothing now, so the words go to the agent instead. */
  private obey(command: TalkCommand): boolean {
    const { speaker } = this.ports;
    const speaking = this.interrupting;
    if (command.type === "repeat" && !speaker.canRepeat) return false;
    if (command.type === "skip" && !speaking) return false;
    if (command.type === "retry" && !this.unsent) return false;
    if (command.type === "approve" || command.type === "deny") {
      this.approvals = this.approvals.filter((notice) => notice.waiting?.() !== false);
      if (this.approvals.length === 0) return false;
    }
    const jobs = command.type === "status" ? this.ports.jobs() : null;
    if (command.type === "status" && jobs === null) return false;
    if (command.type === "skip") {
      speaker.skip();
      this.dismiss();
      return true;
    }
    if (command.type === "rate") {
      const rate = clampRate(command.to ?? speaker.rate + (command.change ?? 0));
      speaker.setRate(rate);
      this.ports.saveRate(rate);
      if (command.thenRepeat && speaker.canRepeat) {
        this.endInterruption();
        speaker.repeat();
        this.ports.onChange();
        return true;
      }
      this.dismiss();
      if (!speaking) speaker.say(`Speed ${rate}.`, { repeatable: false });
      return true;
    }
    this.endInterruption();
    switch (command.type) {
      case "stop":
        if (!speaking && this.working) this.cancel();
        break;
      case "pause":
        break;
      case "cancel":
        this.cancel();
        break;
      case "repeat":
        speaker.repeat();
        break;
      case "retry": {
        const text = this.unsent;
        this.unsent = "";
        this.deliver(text, this.notes.splice(0));
        break;
      }
      case "approve":
      case "deny":
        this.answerApproval(command.type === "approve");
        break;
      case "status":
        speaker.say(jobs!);
        break;
      case "sleep":
        this.asleep = true;
        this.ports.tone("sleep");
        break;
      case "wake":
        this.ports.tone("listen");
        break;
      case "new":
        this.ports.newConversation();
        this.setWorking(false);
        speaker.say("New conversation.", { repeatable: false });
        break;
      case "end":
        this.ports.end();
        break;
    }
    this.ports.onChange();
    return true;
  }

  private answerApproval(approved: boolean) {
    const notice = this.approvals.pop()!;
    notice.decide!(approved).then(
      () => {
        this.ports.speaker.say(`${approved ? "Approved" : "Denied"}: ${notice.title}.`, {
          repeatable: false,
        });
        // One read out earlier was talked over by this one, so it is asked again.
        this.questionMs = 0;
        this.notices.unshift(...this.approvals.splice(0));
      },
      (error: unknown) => {
        this.approvals.push(notice);
        this.fail("That answer did not go through.", error);
      },
    );
  }

  private cancel() {
    this.ports.cancelTurn().then(
      () => this.ports.speaker.say("Stopped.", { repeatable: false }),
      (error: unknown) => this.fail("I could not stop it.", error),
    );
  }

  wake() {
    this.asleep = false;
    this.ports.tone("listen");
    this.ports.onChange();
  }

  sleep() {
    this.obey({ type: "sleep" });
  }

  /** Announcements and the working tone, both only while nobody talks. */
  private waitQuietly(ms: number) {
    if (this.asleep || this.status === "hearing" || this.ports.speaker.busy) {
      this.workingMs = 0;
      return;
    }
    this.answerMs = Math.max(0, this.answerMs - ms);
    this.questionMs = Math.max(0, this.questionMs - ms);
    // Without a voice they wait, or a permission would be asked for in silence.
    if (
      this.notices.length > 0 &&
      this.answerMs === 0 &&
      this.questionMs === 0 &&
      !this.ports.speaker.off &&
      this.tracker.quietMs >= NOTICE_QUIET_MS
    ) {
      this.tellNews();
      return;
    }
    if (!this.working) return;
    this.workingMs += ms;
    if (this.workingMs < WORKING_TONE_MS) return;
    this.workingMs = 0;
    this.ports.tone("working");
  }

  /** Says what is next: many results in one summary, a question or permission always by itself. */
  private tellNews() {
    this.notices = this.notices.filter((notice) => notice.waiting?.() !== false);
    const results = this.notices.filter((notice) => notice.waiting === undefined);
    const told = results.length > MAX_SEPARATE ? results : this.notices.slice(0, 1);
    this.notices = this.notices.filter((notice) => !told.includes(notice));
    const [notice] = told;
    if (!notice) return;
    // After a long absence, one summary beats minutes of catching up.
    const text =
      told.length === 1
        ? notice.text
        : `${told.length} updates. ${told.map((next) => firstLine(next.text)).join(" ")}`;
    this.notes = [...this.notes, ...told.map((next) => next.note)].slice(-MAX_NOTES);
    if (notice.decide) this.approvals.push(notice);
    if (notice.waiting) this.questionMs = QUESTION_MS;
    this.ports.speaker.say(text);
    for (const next of told) next.onSaid?.();
  }

  /** Ends the conversation: silence at once, and transcripts on their way are dropped. */
  stop() {
    this.clearUtterance();
    this.ports.speaker.stop();
  }

  /** A failure the user must hear, since they may not be looking. */
  fail(text: string, error?: unknown) {
    if (error !== undefined) console.error("[talk]", text, error);
    this.ports.tone("error");
    this.ports.speaker.say(text, { repeatable: false });
  }
}

const firstLine = (text: string) => text.split("\n", 1)[0]!;
