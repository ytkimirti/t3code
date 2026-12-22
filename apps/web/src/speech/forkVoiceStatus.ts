import { useSyncExternalStore } from "react";

/** Fork: what a voice note is doing in the thread it was spoken into, for the sidebar. */
export type ForkVoiceStatus = "dictating" | "transcribing";

let statuses: ReadonlyMap<string, ForkVoiceStatus> = new Map();
const listeners = new Set<() => void>();

export function setForkVoiceStatuses(next: ReadonlyMap<string, ForkVoiceStatus>) {
  statuses = next;
  for (const listener of listeners) listener();
}

export const forkVoiceStatus = (threadKey: string) => statuses.get(threadKey) ?? null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useForkVoiceStatus = (threadKey: string) =>
  useSyncExternalStore(subscribe, () => forkVoiceStatus(threadKey));
