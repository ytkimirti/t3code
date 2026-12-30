import { useNavigate } from "@tanstack/react-router";

import { readTalkThread } from "../../forkTalk/talkSession";
import { useWaitingTalkThread } from "../../forkTalk/talkSidebar";
import { buildThreadRouteParams } from "../../threadRoutes";

/** Shows Talk's conversation, first the one that waits for an answer. */
export function useShowTalkThread() {
  const navigate = useNavigate();
  const waiting = useWaitingTalkThread();
  return () => {
    const thread = waiting ?? readTalkThread();
    if (!thread) return;
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(thread) });
  };
}

/** Turns Talk on or off: Ctrl+Shift+Space on every platform. */
export function isTalkToggle(
  event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
): boolean {
  return (
    event.code === "Space" && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey
  );
}
