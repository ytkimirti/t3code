import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import {
  effectiveSnoozed,
  type ThreadSnoozeShell,
} from "@t3tools/client-runtime/state/thread-settled";
import { msg } from "gt-react";

import type { SidebarThreadSummary } from "../../types";
import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "../Sidebar.logic";

type ThreadStatusInput = Parameters<typeof resolveThreadStatusPill>[0]["thread"];

const NEEDS_USER_STATUS_LABELS: ReadonlySet<string> = new Set([
  msg("Pending Approval"),
  msg("Awaiting Input"),
  msg("Guest Request"),
  msg("Failed"),
  msg("Completed"),
]);

/**
 * Every match must clear once handled or visited, or repeated jumps keep landing on it,
 * so a ready plan counts only while its completion is unseen.
 */
export function threadNeedsUser(
  thread: ThreadStatusInput & ThreadSnoozeShell & Pick<SidebarThreadSummary, "settledOverride">,
  localLastVisitedAt: string | undefined,
  now: string,
): boolean {
  if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) return false;
  const visitedThread = {
    ...thread,
    lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt),
  };
  const status = resolveThreadStatusPill({ thread: visitedThread });
  if (status === null) return false;
  if (status.label === msg("Plan Ready")) return hasUnseenCompletion(visitedThread);
  return NEEDS_USER_STATUS_LABELS.has(status.label);
}

export function resolveNextUnreadThreadKey<T>(input: {
  threadKeys: readonly T[];
  currentThreadKey: T | null;
  isUnread: (threadKey: T) => boolean;
}): T | null {
  const { currentThreadKey, isUnread, threadKeys } = input;
  const currentIndex = currentThreadKey === null ? -1 : threadKeys.indexOf(currentThreadKey);
  for (let offset = 1; offset <= threadKeys.length; offset += 1) {
    const threadKey = threadKeys[(currentIndex + offset) % threadKeys.length];
    if (threadKey !== undefined && threadKey !== currentThreadKey && isUnread(threadKey)) {
      return threadKey;
    }
  }
  return null;
}
