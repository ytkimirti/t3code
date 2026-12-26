import { useAtomMount, useAtomSet } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { createThreadVisitTracker } from "@t3tools/client-runtime/state/thread-visits";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { use, useEffect } from "react";
import { HiddenThreadContext } from "./backgroundThread";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../../connection/catalog";
import { useThreadHtmlPreviewTheme } from "../../hooks/useHtmlRenderTheme";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useUiStateStore } from "../../uiStateStore";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { recentThreadViewsAtom, recordThreadView } from "../../state/recentThreadKeepAlive";
import { threadOpens } from "~/state/threadOpens";

// A thread pop-out is viewed through its own window, so each window has its own tracker.
const threadVisitTrackers = new WeakMap<Window, ReturnType<typeof createThreadVisitTracker>>();

// A scheduled wake can take effect without a newer server update, so the
// tracker is told when one does and can clear Woke at once.
const wakeAwareVisitShell = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.make((get) => {
    const shell = get(environmentThreadShells.threadShellAtom(ref));
    if (shell === null) return null;
    const nowMs = Date.now();
    const wokeAt = threadWokeAt(shell, { now: new Date(nowMs).toISOString() });
    const wakeAtMs = shell.snoozedUntil == null ? NaN : Date.parse(shell.snoozedUntil);
    if (wokeAt === null && wakeAtMs > nowMs) {
      const timer = setTimeout(
        () => get.refreshSelf(),
        Math.min(wakeAtMs - nowMs + 50, 2_147_483_647),
      );
      get.addFinalizer(() => clearTimeout(timer));
    }
    return { ...shell, wokeAt };
  }).pipe(Atom.withLabel(`web-thread-visit-shell:${key}`));
});

function threadVisitTrackerFor(view: Window) {
  const existing = threadVisitTrackers.get(view);
  if (existing) return existing;
  const isViewed = () => {
    const activity = getDocumentActivity(view);
    return activity.visible && activity.focused;
  };
  const viewingAtom = Atom.make((get) => {
    get.addFinalizer(subscribeDocumentActivity(() => get.setSelf(isViewed()), view));
    return isViewed();
  }).pipe(Atom.withLabel("document-viewed"));
  // Count uninterrupted foreground time for this result, independent of shell updates.
  const readCompletion = Atom.family((_id: string) =>
    Atom.make((get) => {
      if (!get(viewingAtom)) return false;
      const timer = view.setTimeout(() => get.setSelf(true), 5000);
      get.addFinalizer(() => view.clearTimeout(timer));
      return false;
    }).pipe(Atom.setIdleTTL(0)),
  );
  const visitShell = Atom.family((key: string) =>
    Atom.make((get) => {
      const shell = get(wakeAwareVisitShell(key));
      if (
        shell &&
        hasUnseenCompletion(shell) &&
        !get(readCompletion(`${key}:${shell.latestRun?.completedAt}`))
      )
        return null;
      return shell;
    }).pipe(Atom.setIdleTTL(0)),
  );
  const tracker = createThreadVisitTracker({
    threadOpens,
    threadShellAtom: (ref) => visitShell(threadKey(ref)),
    sessionGenerationAtom: environmentCatalog.sessionGenerationAtom,
    visit: threadEnvironment.visit,
    markLocalVisit: (ref, visitedAt) =>
      useUiStateStore.getState().markThreadVisited(scopedThreadKey(ref), visitedAt),
    viewingAtom,
  });
  threadVisitTrackers.set(view, tracker);
  return tracker;
}

// The visit watermark is the one part of the chat view that follows the
// shell's updatedAt, which ticks while a run streams. The tracker subscribes to
// it outside React, so ChatView keeps reading the quiet shell.
export function ThreadVisitWatermark(props: { readonly threadRef: ScopedThreadRef }) {
  const hidden = use(HiddenThreadContext);
  const key = threadKey(props.threadRef);
  const updateViews = useAtomSet(recentThreadViewsAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the live subscription registry in step with the visible chat, including pop-outs.
  useEffect(() => {
    if (!hidden) updateViews((previous) => recordThreadView(previous, key));
  }, [hidden, key, updateViews]);
  useAtomMount(threadVisitTrackerFor(useOwnerWindow())(hidden ? null : props.threadRef));
  useThreadHtmlPreviewTheme(props.threadRef);
  return null;
}
