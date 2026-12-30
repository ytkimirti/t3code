import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { TalkVoiceChange, TalkVoiceSettings } from "@t3tools/contracts/forkTalk";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";

const requests = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "fork-talk:voice-requests",
  tag: WS_METHODS.subscribeForkTalkVoice,
  idleTtlMs: 0,
});
const answer = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "fork-talk:voice-answer",
  tag: WS_METHODS.forkTalkVoiceAnswer,
});

/** Lets the agent of `ref` change the voice through its tool, until the returned function runs. */
export function serveVoiceRequests(
  { environmentId, threadId }: ScopedThreadRef,
  apply: (change: TalkVoiceChange) => TalkVoiceSettings,
) {
  let served: string | null = null;
  return appAtomRegistry.subscribe(requests({ environmentId, input: { threadId } }), (result) => {
    const request = Option.getOrNull(AsyncResult.value(result));
    // The last request comes again whenever the connection changes state.
    if (!request || request.requestId === served) return;
    served = request.requestId;
    const settings = apply(request.change);
    void runAtomCommand(appAtomRegistry, answer, {
      environmentId,
      input: { requestId: request.requestId, settings },
    });
  });
}
