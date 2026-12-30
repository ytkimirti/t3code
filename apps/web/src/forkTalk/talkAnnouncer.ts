import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { RunId, RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  type BackgroundThreadMemory,
  type BackgroundThreadSnapshot,
  nextBackgroundThreadAnnouncement,
  resolveBackgroundThreadRequest,
  resolveBackgroundThreadRunStatus,
} from "../components/backgroundThreadAnnouncement";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import { environmentThreadDetails, environmentThreadShells } from "../state/threads";
import type { SidebarThreadSummary } from "../types";
import type { TalkNotice } from "./talkEngine";
import { firstSentence } from "./talkText";

const DETAIL_TIMEOUT_MS = 6_000;

export type TalkThreadEvent = "completed" | "failed" | "approval" | "input";

/** What just happened to one thread, by the rules of the app's own background announcements. */
export function talkThreadEvent(
  memory: BackgroundThreadMemory,
  snapshot: BackgroundThreadSnapshot,
): { readonly memory: BackgroundThreadMemory; readonly event: TalkThreadEvent | null } {
  const next = nextBackgroundThreadAnnouncement(memory, [snapshot], null);
  if (next.announcement === null) return { memory: next.memory, event: null };
  const before = memory.get(snapshot.key);
  const asked =
    snapshot.request !== null &&
    (snapshot.request !== before?.request || snapshot.requestId !== before.requestId);
  if (asked) return { memory: next.memory, event: snapshot.request };
  if (snapshot.runStatus === "completed") return { memory: next.memory, event: "completed" };
  // Stopping a turn is the user's own doing, which needs no announcement.
  return { memory: next.memory, event: snapshot.runStatus === "failed" ? "failed" : null };
}

/** The question or permission a thread waits on, in words. */
export function requestText(
  requests: PendingThreadRequests | null,
  event: TalkThreadEvent,
): string | null {
  const input = event === "input" ? requests?.userInputs.at(-1) : undefined;
  if (input) {
    return input.questions
      .map((question) => {
        const options = question.options.map((option) => option.label).join(", or ");
        return `${question.question}${options ? ` Options: ${options}.` : ""}`;
      })
      .join(" ");
  }
  const approval = event === "approval" ? requests?.approvals.at(-1) : undefined;
  if (!approval) return null;
  return approval.reason ?? approval.detail ?? "";
}

/** What the agent said last in a run that has ended, or null while the thread is still loading. */
export function finalMessage(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "visibleTurnItems"> | null,
  runId: RunId | null,
): string | null {
  if (!projection?.runs.some((run) => run.id === runId && run.completedAt !== null)) return null;
  const last = projection.visibleTurnItems.findLast(
    ({ item }) => item.type === "assistant_message" && item.runId === runId,
  )?.item;
  return last?.type === "assistant_message" ? last.text : "";
}

/** `detail`: the question, the permission asked for, or the agent's last message. */
export function talkNotice(
  title: string,
  ref: ScopedThreadRef,
  event: TalkThreadEvent,
  detail: string | null,
): TalkNotice {
  const asks = event === "approval" || event === "input";
  const state = {
    approval: "needs approval",
    input: "has a question",
    failed: "failed",
    completed: "is done",
  }[event];
  const said = firstSentence(detail ?? "", asks ? 400 : 240);
  const forAgent = asks ? (detail ?? "").slice(0, 600) : said;
  return {
    title,
    text: `${title} ${state}.\n${said}`,
    note: `"${title}" (thread ${ref.threadId}, environment ${ref.environmentId}) ${state}${forAgent ? `: ${forAgent}` : ""}`,
  };
}

/** Tells `announce` when threads outside the conversation finish, fail or need an answer. */
export function startTalkAnnouncer(
  registry: AtomRegistry.AtomRegistry,
  input: {
    /** The conversation speaks for itself; only a question its agent asked is announced. */
    readonly isTalkThread: (thread: SidebarThreadSummary) => boolean;
    readonly announce: (notice: TalkNotice) => void;
    /** What a job from the conversation came to before anyone was listening. */
    readonly missed: (thread: SidebarThreadSummary, ref: ScopedThreadRef) => TalkThreadEvent | null;
    readonly toldResult: (ref: ScopedThreadRef, runId: RunId | null, said: string) => void;
    readonly toldRequest: (ref: ScopedThreadRef, requestId: string | null) => void;
    /** Answers a permission request with the user's own word. */
    readonly decide: (
      ref: ScopedThreadRef,
      requestId: RuntimeRequestId,
      approved: boolean,
    ) => Promise<void>;
  },
): () => void {
  const memories = new Map<string, BackgroundThreadMemory>();
  const details = new Set<() => void>();

  /** The list row only knows that something happened; the thread itself has the words. */
  const whenLoaded = <State, Detail>(
    atom: Atom.Atom<State>,
    pick: (state: State) => Detail | null,
    done: (detail: Detail | null) => void,
  ) => {
    let unsubscribe = () => {};
    const close = () => {
      window.clearTimeout(timer);
      details.delete(close);
      unsubscribe();
    };
    const finish = (detail: Detail | null) => {
      if (!details.has(close)) return;
      close();
      done(detail);
    };
    const read = (state: State) => {
      const detail = pick(state);
      if (detail !== null) finish(detail);
    };
    const timer = window.setTimeout(() => finish(null), DETAIL_TIMEOUT_MS);
    details.add(close);
    unsubscribe = registry.subscribe(atom, read);
    read(registry.get(atom));
  };

  const announce = (thread: SidebarThreadSummary, ref: ScopedThreadRef, event: TalkThreadEvent) => {
    if (event === "completed" || event === "failed") {
      const runId = thread.latestRun?.runId ?? null;
      whenLoaded(
        environmentThreadDetails.stateAtom(ref),
        ({ data }) => finalMessage(Option.getOrNull(data), runId),
        (text) =>
          input.announce({
            ...talkNotice(thread.title, ref, event, text),
            onSaid: () => input.toldResult(ref, runId, firstSentence(text ?? "")),
          }),
      );
      return;
    }
    const { requestId } = resolveBackgroundThreadRequest(thread);
    whenLoaded(
      environmentThreadDetails.pendingRequestsAtom(ref),
      (requests) =>
        (event === "approval" ? requests?.approvals : requests?.userInputs)?.length
          ? requests
          : null,
      (requests) => {
        const notice: TalkNotice = {
          ...talkNotice(thread.title, ref, event, requestText(requests, event)),
          waiting: () => {
            const now = registry.get(environmentThreadShells.threadShellAtom(ref));
            return now !== null && resolveBackgroundThreadRequest(now).requestId === requestId;
          },
          onSaid: () => input.toldRequest(ref, requestId),
        };
        const approval = event === "approval" ? requests?.approvals.at(-1) : undefined;
        input.announce(
          approval === undefined
            ? notice
            : {
                ...notice,
                decide: (approved) => input.decide(ref, approval.requestId, approved),
              },
        );
      },
    );
  };

  const update = () => {
    const live = registry.get(liveShellEnvironmentIdsAtom);
    const underParent = registry.get(environmentThreadShells.delegatedUnderParentAtom);
    const now = new Date().toISOString();
    for (const thread of registry.get(environmentThreadShells.quietThreadShellsAtom)) {
      if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) continue;
      if (!live.has(thread.environmentId)) continue;
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      const key = scopedThreadKey(ref);
      const known = memories.get(key);
      const snoozed = effectiveSnoozed(thread, { now });
      const { memory, event: happened } = talkThreadEvent(known ?? new Map(), {
        key,
        title: thread.title,
        ...resolveBackgroundThreadRequest(thread),
        runId: thread.latestRun?.runId ?? null,
        runStatus: resolveBackgroundThreadRunStatus(thread),
        activeRunId: thread.runtime?.activeRunId ?? null,
        snoozed,
      });
      memories.set(key, memory);
      const event = known || snoozed ? happened : input.missed(thread, ref);
      // A delegated task reports to the thread that gave it, which then speaks for both.
      if (event === null || underParent.has(key)) continue;
      if (event === "approval" || event === "input" || !input.isTalkThread(thread))
        announce(thread, ref, event);
    }
  };

  const unsubscribes = [
    registry.subscribe(environmentThreadShells.quietThreadShellsAtom, update),
    registry.subscribe(liveShellEnvironmentIdsAtom, update),
    registry.subscribe(environmentThreadShells.delegatedUnderParentAtom, () => {}),
  ];
  update();
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    for (const close of details) close();
  };
}
