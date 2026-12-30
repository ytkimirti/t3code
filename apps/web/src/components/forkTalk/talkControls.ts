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
