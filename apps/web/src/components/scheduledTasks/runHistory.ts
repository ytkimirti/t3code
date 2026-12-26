import {
  reportedScheduledRunStatus,
  type ScheduledTask,
  type ScheduledTaskHistoryEntry,
  type ScheduledTaskListResult,
} from "@t3tools/contracts/scheduledTask";

export type Run = Omit<ScheduledTaskHistoryEntry, "threadId" | "status"> & {
  threadId: ScheduledTask["threadId"];
  status: ScheduledTaskHistoryEntry["status"] | ReturnType<typeof reportedScheduledRunStatus>;
};

export function grouped<T, K>(items: readonly T[], key: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

export function dayStart(time: number, offset = 0) {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
}

type Snapshot = Pick<ScheduledTaskListResult, "recentRuns"> & {
  readonly tasks: ReadonlyArray<
    Pick<
      ScheduledTask,
      | "id"
      | "title"
      | "projectId"
      | "threadId"
      | "lastRunAt"
      | "lastRunStatus"
      | "lastRunQueued"
      | "lastRunInProgress"
    >
  >;
};

export function workspaceRuns(data: Snapshot, since: number): Run[] {
  const runs: Run[] = (data.recentRuns ?? []).filter((r) => Date.parse(r.sentAt) >= since);
  // Old servers only expose the last result. Dispatch failures and queued prompts also
  // have no run in the projection, so keep them visible until the prompt starts.
  const observed = new Set(runs.map((r) => `${r.taskId}/${r.sentAt}`));
  for (const task of data.tasks) {
    if (!task.lastRunAt || Date.parse(task.lastRunAt) < since) continue;
    const status = reportedScheduledRunStatus(task);
    if (status === "never" || observed.has(`${task.id}/${task.lastRunAt}`)) continue;
    if (data.recentRuns !== undefined && status === "succeeded") continue;
    runs.push({
      taskId: task.id,
      projectId: task.projectId,
      threadId: task.threadId,
      threadTitle: task.title,
      sentAt: task.lastRunAt,
      completedAt: null,
      status,
    });
  }
  return runs.sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}

export function runTone(status: Run["status"]) {
  switch (status) {
    case "failed":
      return "error";
    case "succeeded":
    case "completed":
      return "success";
    case "running":
    case "starting":
    case "preparing":
      return "info";
    case "queued":
    case "waiting":
      return "warning";
    default:
      return "secondary";
  }
}
