import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadActionReference } from "@t3tools/client-runtime/work-log/item-detail";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import * as DateTime from "effect/DateTime";

import {
  resolveBackgroundThreadRequest,
  resolveBackgroundThreadRunStatus,
} from "../components/backgroundThreadAnnouncement";
import type { SidebarThreadSummary } from "../types";

const KEEP_MS = 24 * 60 * 60_000;
const MAX_LISTED = 20;

type JobState = "running" | "approval" | "input" | "completed" | "failed" | "stopped";

/** A thread the conversation started or sent more work to. */
interface TalkJob {
  readonly ref: ScopedThreadRef;
  readonly title: string;
  /** When it last got work from the conversation. */
  readonly givenAt: number;
  /** The last run whose result the user was told, and the words. Finishing is not telling. */
  readonly toldRunId: string | null;
  readonly told: string;
  /** The last question or permission read out. */
  readonly toldRequestId: string | null;
}

export function jobState(thread: SidebarThreadSummary): JobState {
  const { request } = resolveBackgroundThreadRequest(thread);
  if (request !== null) return request;
  const run = thread.latestRun;
  if (run === null || run.completedAt === null || (thread.runtime?.activeRunId ?? null) !== null)
    return "running";
  if (thread.source.latestRunStopRequested === true) return "stopped";
  const status = resolveBackgroundThreadRunStatus(thread);
  // Its turn ended, but work in the background has not.
  if (status === null) return "running";
  return status === "completed" || status === "failed" ? status : "stopped";
}

const quoted = (titles: ReadonlyArray<string>) =>
  titles.length < 2 ? titles.join("") : `${titles.slice(0, -1).join(", ")}, and ${titles.at(-1)}`;

/**
 * What the user has going from the conversation, kept outside of it: a new conversation, a reload
 * or an agent that forgot must not lose a job, or a result nobody was there to hear.
 */
export class TalkJobs {
  private readonly jobs = new Map<string, TalkJob>();
  /** Streaming rebuilds the item list many times a second; a finished item is read once. */
  private readonly read = new WeakSet<object>();
  private readonly ports: {
    readonly load: () => string | null;
    readonly save: (jobs: string) => void;
    readonly find: (ref: ScopedThreadRef) => SidebarThreadSummary | null;
    readonly now: () => number;
  };

  constructor(ports: TalkJobs["ports"]) {
    this.ports = ports;
    try {
      const saved = JSON.parse(ports.load() ?? "[]") as TalkJob[];
      for (const job of saved) this.jobs.set(scopedThreadKey(job.ref), job);
    } catch {
      // Only what was going on is lost; the threads themselves are not.
    }
  }

  private put(job: TalkJob) {
    this.jobs.set(scopedThreadKey(job.ref), job);
    const oldest = this.ports.now() - KEEP_MS;
    for (const [key, { ref, givenAt }] of this.jobs) {
      const thread = givenAt < oldest ? this.ports.find(ref) : null;
      if (givenAt < oldest && (thread === null || jobState(thread) !== "running"))
        this.jobs.delete(key);
    }
    this.ports.save(JSON.stringify([...this.jobs.values()]));
  }

  /** Picks up the threads the conversation's agent really started or wrote to, not what it said. */
  track(
    items: OrchestrationV2ThreadProjection["visibleTurnItems"],
    environmentId: ScopedThreadRef["environmentId"],
  ) {
    for (const { item } of items) {
      if (item.type !== "dynamic_tool" || this.read.has(item)) continue;
      this.read.add(item);
      if (resolveT3McpToolId(item.toolName) === "t3_thread_interrupt") continue;
      const ref = threadActionReference(item, environmentId);
      if (ref === null) continue;
      const target = { environmentId: ref.environmentId ?? environmentId, threadId: ref.threadId };
      const givenAt = DateTime.toEpochMillis(item.completedAt ?? item.updatedAt);
      const job = this.jobs.get(scopedThreadKey(target));
      if (givenAt < this.ports.now() - KEEP_MS || (job && job.givenAt >= givenAt)) continue;
      this.put({
        ref: target,
        title: this.ports.find(target)?.title ?? job?.title ?? "",
        givenAt,
        toldRunId: job?.toldRunId ?? null,
        told: job?.told ?? "",
        toldRequestId: job?.toldRequestId ?? null,
      });
    }
  }

  /** The user has heard how this run ended. */
  toldResult(ref: ScopedThreadRef, runId: string | null, told: string) {
    const job = this.jobs.get(scopedThreadKey(ref));
    if (job) this.put({ ...job, toldRunId: runId, told });
  }

  toldRequest(ref: ScopedThreadRef, requestId: string | null) {
    const job = this.jobs.get(scopedThreadKey(ref));
    if (job) this.put({ ...job, toldRequestId: requestId });
  }

  /** What a job came to while nobody listened, unless the user has opened the thread since. */
  missed(
    thread: SidebarThreadSummary,
    ref: ScopedThreadRef,
    visitedAt: string | undefined,
  ): Exclude<JobState, "running" | "stopped"> | null {
    const job = this.jobs.get(scopedThreadKey(ref));
    if (!job) return null;
    const state = jobState(thread);
    if (state === "approval" || state === "input") {
      const { requestId } = resolveBackgroundThreadRequest(thread);
      return requestId === null || requestId !== job.toldRequestId ? state : null;
    }
    const run = thread.latestRun;
    if ((state !== "completed" && state !== "failed") || !run) return null;
    if (run.runId === job.toldRunId) return null;
    return visitedAt && Date.parse(visitedAt) >= Date.parse(run.completedAt ?? "") ? null : state;
  }

  private list() {
    return [...this.jobs.values()]
      .toSorted((a, b) => b.givenAt - a.givenAt)
      .flatMap((job) => {
        const thread = this.ports.find(job.ref);
        // Archiving a thread takes it off the list; one on a computer that is offline stays.
        if (thread?.archivedAt) return [];
        const state = thread ? jobState(thread) : null;
        const isTold = thread !== null && thread.latestRun?.runId === job.toldRunId;
        const asked =
          thread !== null &&
          job.toldRequestId !== null &&
          resolveBackgroundThreadRequest(thread).requestId === job.toldRequestId;
        return [{ job, state, isTold, asked, title: thread?.title ?? job.title }];
      })
      .slice(0, MAX_LISTED);
  }

  /** The list for the agent, sent with the user's words; empty without jobs. */
  brief(): string {
    const lines = this.list().map(({ job, state, isTold, asked, title }) => {
      const read = asked ? "read out to me" : "not read out to me yet";
      const status = {
        running: "running",
        approval: `waiting for my approval, ${read}`,
        input: `waiting for my answer to a question, ${read}`,
        completed: isTold ? `done, read out to me: ${job.told}` : "done, not read out to me yet",
        failed: isTold ? `failed, read out to me: ${job.told}` : "failed, not read out to me yet",
        stopped: "stopped",
        offline: "its computer is offline",
      }[state ?? "offline"];
      return `- "${title}" (thread ${job.ref.threadId}, environment ${job.ref.environmentId}): ${status}`;
    });
    // oxlint-disable-next-line t3code/no-untranslated-copy -- for the agent, not the screen
    return lines.length === 0 ? "" : `[My jobs from Talk, newest first:\n${lines.join("\n")}]`;
  }

  /** The list as the user hears it; null without jobs. */
  spoken(): string | null {
    const jobs = this.list();
    if (jobs.length === 0) return null;
    // A result the user has heard is not news; a question still waiting always is.
    const titles = (wanted: JobState) =>
      jobs.flatMap(({ state, isTold, title }) =>
        state === wanted && ((state !== "completed" && state !== "failed") || !isTold)
          ? [title]
          : [],
      );
    const running = titles("running");
    const done = titles("completed");
    const news = [
      ...titles("approval").map((title) => `${title} needs your approval.`),
      ...titles("input").map((title) => `${title} has a question for you.`),
      ...(running.length ? [`${running.length} running: ${quoted(running)}.`] : []),
      ...titles("failed").map((title) => `${title} failed.`),
      ...(done.length ? [`Done: ${quoted(done)}.`] : []),
    ];
    // oxlint-disable-next-line t3code/no-untranslated-copy -- spoken by the English voice
    return news.length ? news.join(" ") : "Nothing is running, and you have heard every result.";
  }
}
