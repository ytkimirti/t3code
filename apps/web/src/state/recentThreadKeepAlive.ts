import {
  arrayElementsEqual,
  parseThreadKey,
  threadKey,
} from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { getDocumentActivity, subscribeDocumentActivity } from "../lib/documentActivity";
import { liveShellEnvironmentIdsAtom } from "./shell";
import { environmentThreadDetails, environmentThreadShells } from "./threads";

// A live detail stream also keeps the host's provider session loaded. Bound the total across machines.
const MAX_RECENT = 5;
const WARM_DELAY_MS = 750;

export const recentThreadViewsAtom = Atom.make<readonly string[]>([]).pipe(
  Atom.withLabel("web-recent-thread-views"),
);

export function recordThreadView(previous: readonly string[], key: string): readonly string[] {
  return previous[0] === key
    ? previous
    : [key, ...previous.filter((id) => id !== key)].slice(0, MAX_RECENT);
}

export function recentThreadCandidates(
  threads: readonly EnvironmentThreadShell[],
  live: ReadonlySet<ScopedThreadRef["environmentId"]>,
  views: readonly string[],
  now: string,
) {
  const cutoff = new Date(Date.parse(now) - 48 * 60 * 60_000).toISOString();
  const eligible = new Map<string, string>();
  for (const thread of threads) {
    if (
      !live.has(thread.environmentId) ||
      thread.settledOverride === "settled" ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      thread.lineage.sideChat ||
      thread.lineage.workflowStep ||
      thread.lineage.relationshipToParent === "subagent" ||
      effectiveSnoozed(thread, { now })
    ) {
      continue;
    }
    const key = threadKey({ environmentId: thread.environmentId, threadId: thread.id });
    const lastMessage = thread.latestUserMessageAt ?? thread.createdAt;
    if (lastMessage >= cutoff || views.includes(key)) eligible.set(key, lastMessage);
  }
  const keys = views.filter((key) => eligible.has(key));
  // After launch or wake, also prepare recent conversations started on another device.
  if (keys.length < MAX_RECENT) {
    for (const key of keys) eligible.delete(key);
    for (const [key] of [...eligible].sort((a, b) => b[1].localeCompare(a[1]))) {
      keys.push(key);
      if (keys.length === MAX_RECENT) break;
    }
  }
  return keys;
}

// Don't pin agent sessions indefinitely in a minimized window. Brief app switches keep the cache hot.
const warmWindowAtom = Atom.make((get) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    clearTimeout(timer);
    if (getDocumentActivity().visible) get.setSelf(true);
    else timer = setTimeout(() => get.setSelf(false), 5 * 60_000);
  };
  get.addFinalizer(subscribeDocumentActivity(update));
  get.addFinalizer(() => clearTimeout(timer));
  return getDocumentActivity().visible;
}).pipe(Atom.withLabel("web-recent-thread-window"));

const candidatesAtom = Atom.make((get) =>
  get(warmWindowAtom)
    ? recentThreadCandidates(
        get(environmentThreadShells.navigationThreadShellsAtom),
        get(liveShellEnvironmentIdsAtom),
        get(recentThreadViewsAtom),
        new Date().toISOString(),
      )
    : [],
).pipe(
  Atom.withEquality(arrayElementsEqual<string>),
  Atom.withLabel("web-recent-thread-candidates"),
);

// Gate only speculative opens. Reading status mounts the same state atom as ChatView and doesn't
// make the queue follow each text delta. A foreground switch always bypasses the timer.
export function createRecentThreadKeepAliveAtom(input: {
  readonly candidates: Atom.Atom<readonly string[]>;
  readonly views: Atom.Atom<readonly string[]>;
  readonly pending: (key: string) => Atom.Atom<boolean>;
}) {
  const ready = Atom.family((_key: string) =>
    Atom.make((get) => {
      const timer = setTimeout(() => get.setSelf(true), WARM_DELAY_MS);
      get.addFinalizer(() => clearTimeout(timer));
      return false;
    }).pipe(Atom.setIdleTTL(0)),
  );
  return Atom.make((get): readonly string[] => {
    const keys = get(input.candidates);
    const views = get(input.views);
    const previous: readonly string[] = Option.getOrUndefined(get.self<readonly string[]>()) ?? [];
    const held = keys.filter((key) => previous.includes(key) || views[0] === key);
    let busy = false;
    for (const key of held) {
      if (get(input.pending(key))) busy = true;
    }
    for (const key of keys) {
      if (busy) break;
      if (held.includes(key)) continue;
      if (!get(ready(key))) break;
      held.push(key);
      busy = get(input.pending(key));
    }
    return held;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-recent-thread-keep-alive"));
}

export const recentThreadKeepAliveAtom = createRecentThreadKeepAliveAtom({
  candidates: candidatesAtom,
  views: recentThreadViewsAtom,
  pending: Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    return Atom.make((get) => {
      const status = get(environmentThreadDetails.statusAtom(ref));
      return (
        status !== "live" &&
        status !== "deleted" &&
        get(environmentThreadDetails.errorAtom(ref)) === null
      );
    }).pipe(Atom.setIdleTTL(0));
  }),
});
