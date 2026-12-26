import { ProjectId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { dayStart, workspaceRuns } from "./runHistory";

const today = new Date(2026, 11, 19, 15).getTime();
const since = dayStart(today, -6);
const task = {
  id: ScheduledTaskId.make("a"),
  title: "Digest",
  threadId: ThreadId.make("thread"),
  projectId: ProjectId.make("repo"),
  lastRunAt: new Date(today).toISOString(),
  lastRunStatus: "failed" as const,
};
const failed = {
  taskId: task.id,
  sentAt: task.lastRunAt,
  threadId: task.threadId,
  threadTitle: task.title,
  projectId: task.projectId,
  status: "failed" as const,
  completedAt: task.lastRunAt,
};

it("keeps seven local calendar days, including one-time runs, and counts a failed dispatch only once", () => {
  const once = {
    ...failed,
    taskId: ScheduledTaskId.make("removed"),
    sentAt: new Date(since).toISOString(),
  };
  const stale = { ...once, sentAt: new Date(since - 1).toISOString() };
  expect(workspaceRuns({ tasks: [task], recentRuns: [once, stale, failed] }, since)).toEqual([
    failed,
    once,
  ]);
  expect(workspaceRuns({ tasks: [task], recentRuns: [once] }, since).map((r) => r.status)).toEqual([
    "failed",
    "failed",
  ]);
});

it("uses the last successful dispatch only when the server does not report thread runs", () => {
  const tasks = [{ ...task, lastRunStatus: "succeeded" as const }];
  expect(workspaceRuns({ tasks }, since)).toHaveLength(1);
  expect(workspaceRuns({ tasks, recentRuns: [] }, since)).toEqual([]);
});
