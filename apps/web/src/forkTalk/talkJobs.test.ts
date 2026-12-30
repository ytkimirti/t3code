import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { beforeEach, expect, it } from "vite-plus/test";
import type { SidebarThreadSummary } from "../types";
import { TalkJobs } from "./talkJobs";

const dev = EnvironmentId.make("dev");
const ref = (id: string) => scopeThreadRef(dev, ThreadId.make(id));
const NOW = Date.parse("2026-12-30T12:00:00Z");
const HOUR = 60 * 60_000;

let saved: string | null;
let now: number;
let threads: Map<string, SidebarThreadSummary>;

const open = () =>
  new TalkJobs({
    load: () => saved,
    save: (jobs) => (saved = jobs),
    find: (target: ScopedThreadRef) => threads.get(scopedThreadKey(target)) ?? null,
    now: () => now,
  });

/** A thread as the app lists it, with only what a job's state is read from. */
function thread(
  id: string,
  title: string,
  state: "running" | "completed" | "failed" | "approval",
  runId = `${id}-1`,
) {
  const ended = state === "completed" || state === "failed";
  const shell = {
    id,
    environmentId: dev,
    title,
    archivedAt: null,
    hasPendingApprovals: state === "approval",
    hasPendingUserInput: false,
    pendingBackgroundTasks: [],
    latestRun: {
      runId,
      status: ended ? state : "running",
      completedAt: ended ? "2026-12-30T11:00:00Z" : null,
    },
    runtime: { activeRunId: ended ? null : runId },
    source: { pendingRuntimeRequest: state === "approval" ? { id: `${id}-ask` } : null },
  } as unknown as SidebarThreadSummary;
  threads.set(scopedThreadKey(ref(id)), shell);
  return shell;
}

/** A finished tool call of the conversation's agent, as it reaches the app. */
const call = (tool: string, id: string, at: number, output: object = {}) =>
  ({
    item: {
      type: "dynamic_tool",
      threadId: "talk",
      status: "completed",
      toolName: `mcp__t3-code__${tool}`,
      input: { environmentId: "dev" },
      output: { threadId: id, ...output },
      completedAt: DateTime.makeUnsafe(at),
      updatedAt: DateTime.makeUnsafe(at),
    },
  }) as unknown as OrchestrationV2ThreadProjection["visibleTurnItems"][number];

beforeEach(() => {
  saved = null;
  now = NOW;
  threads = new Map();
});

it("lists only threads really started or written to, newest first, across a reload", () => {
  thread("a", "Fix login", "running");
  thread("b", "Search docs", "completed");
  thread("c", "Never started", "running");
  open().track(
    [
      call("t3_thread_launch", "a", NOW - 3_000),
      call("t3_thread_send", "b", NOW - 2_000),
      call("t3_thread_launch", "c", NOW - 1_000, { isError: true }),
      call("t3_thread_interrupt", "c", NOW - 1_000),
      call("t3_thread_read", "c", NOW - 1_000),
    ],
    dev,
  );
  const jobs = open();
  expect(jobs.brief()).toBe(
    `[My jobs from Talk, newest first:
- "Search docs" (thread b, environment dev): done, not read out to me yet
- "Fix login" (thread a, environment dev): running]`,
  );
  expect(jobs.spoken()).toBe("1 running: Fix login. Done: Search docs.");
});

it("knows what the user has heard, until the thread gets more work", () => {
  thread("a", "Fix login", "completed");
  const jobs = open();
  jobs.track([call("t3_thread_launch", "a", NOW)], dev);
  jobs.toldResult(ref("a"), "a-1", "Login works.");
  expect(open().brief()).toContain("done, read out to me: Login works.");
  expect(open().spoken()).toBe("Nothing is running, and you have heard every result.");
  const again = thread("a", "Fix login", "completed", "a-2");
  expect(open().brief()).toContain("done, not read out to me yet");
  expect(open().missed(again, ref("a"), undefined)).toBe("completed");
});

it("brings up a result nobody heard once, unless its thread was opened since", () => {
  const done = thread("a", "Fix login", "completed");
  const jobs = open();
  expect(jobs.missed(done, ref("a"), undefined)).toBeNull();
  jobs.track([call("t3_thread_launch", "a", NOW)], dev);
  expect(jobs.missed(done, ref("a"), undefined)).toBe("completed");
  expect(jobs.missed(done, ref("a"), "2026-12-30T10:00:00Z")).toBe("completed");
  expect(jobs.missed(done, ref("a"), "2026-12-30T11:30:00Z")).toBeNull();
  jobs.toldResult(ref("a"), "a-1", "");
  expect(open().missed(done, ref("a"), undefined)).toBeNull();
});

it("brings up a permission still waiting, but not one already read out", () => {
  const asking = thread("a", "Deploy", "approval");
  const jobs = open();
  jobs.track([call("t3_thread_launch", "a", NOW)], dev);
  expect(jobs.missed(asking, ref("a"), undefined)).toBe("approval");
  jobs.toldRequest(ref("a"), "a-ask");
  expect(jobs.missed(asking, ref("a"), undefined)).toBeNull();
  expect(jobs.brief()).toContain("waiting for my approval, read out to me");
  expect(jobs.spoken()).toBe("Deploy needs your approval.");
});

it("forgets jobs after a day, except one still running", () => {
  thread("a", "Old", "completed");
  thread("b", "Long", "running");
  thread("c", "New", "running");
  const jobs = open();
  jobs.track([call("t3_thread_launch", "a", NOW), call("t3_thread_launch", "b", NOW)], dev);
  now += 25 * HOUR;
  jobs.track([call("t3_thread_launch", "c", now), call("t3_thread_launch", "a", NOW)], dev);
  expect(jobs.spoken()).toBe("2 running: New, and Long.");
});

it("starts empty on a damaged list", () => {
  saved = "{";
  expect(open().spoken()).toBeNull();
});
