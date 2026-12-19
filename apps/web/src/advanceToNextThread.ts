import type { ScopedThreadRef } from "@t3tools/contracts";

/** Snapshots the thread after `threadRef` in the list; the returned function navigates there. */
type PlanAdvanceToNextThread = (
  threadRef: ScopedThreadRef,
  intent: "next" | "voice-next",
) => () => void;

let registeredPlanner: PlanAdvanceToNextThread | null = null;

export function registerAdvanceToNextThread(planner: PlanAdvanceToNextThread): () => void {
  registeredPlanner = planner;
  return () => {
    if (registeredPlanner === planner) registeredPlanner = null;
  };
}

/** Null means no sidebar is mounted to supply the list order. */
export function planAdvanceToNextThread(
  threadRef: ScopedThreadRef,
  intent: "next" | "voice-next" = "next",
): (() => void) | null {
  return registeredPlanner?.(threadRef, intent) ?? null;
}
