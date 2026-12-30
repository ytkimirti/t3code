import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as TalkVoice from "../../../forkTalk/TalkVoice.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { TalkToolkit } from "./tools.ts";

const refused = (message: string) =>
  Effect.fail(new OrchestratorMcpFailure({ code: "invalid_request", message }));

export const layer = McpToolAccess.toLayer(TalkToolkit, {
  t3_talk_voice: McpToolAccess.actsAsCaller((change) =>
    Effect.gen(function* () {
      if (change.speed !== undefined && change.speedBy !== undefined)
        return yield* refused("Give `speed` or `speedBy`, not both.");
      if (change.volume !== undefined && change.volumeBy !== undefined)
        return yield* refused("Give `volume` or `volumeBy`, not both.");
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        yield* McpInvocationContext.McpInvocationContext,
        "t3_talk_voice",
      );
      const result = yield* (yield* TalkVoice.TalkVoice).change(thread.threadId, change);
      if (result === "not-talking")
        return yield* refused(
          "No Talk client is connected to this thread, so nothing changed. Talk is off, is speaking in another thread, or its app is older than this tool.",
        );
      if (result === "no-answer")
        return yield* refused(
          "The Talk client did not answer in time, so the change may not have applied. Call again without arguments to read the settings.",
        );
      return result;
    }),
  ),
});
