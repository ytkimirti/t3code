import { useNavigate } from "@tanstack/react-router";

import { readTalkThread, startTalk } from "../../forkTalk/talkSession";
import { buildThreadRouteParams } from "../../threadRoutes";

/** Turns Talk on, if it is off, and shows its conversation. */
export function useOpenTalk() {
  const navigate = useNavigate();
  return () => {
    startTalk();
    const thread = readTalkThread();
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
