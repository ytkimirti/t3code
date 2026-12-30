import {
  TALK_SPEED,
  TALK_VOLUME,
  TalkVoiceName,
  TalkVoiceSettings,
} from "@t3tools/contracts/forkTalk";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const optional = (description: string) =>
  Schema.optionalKey(Schema.Finite.annotate({ description }));

const TalkVoiceTool = Tool.make("t3_talk_voice", {
  description:
    "Read or change the voice that reads this thread aloud in Talk. Returns the settings now in effect; no arguments only reads. Applies at once and is remembered.",
  parameters: Schema.Struct({
    speed: optional(`${TALK_SPEED.min} (normal) to ${TALK_SPEED.max}.`),
    speedBy: optional("Relative: -0.5 is slower, 0.5 faster."),
    voice: Schema.optionalKey(
      TalkVoiceName.annotate({
        description: "F1 to F5 are female, M1 to M5 male. M2 is the default.",
      }),
    ),
    volume: optional(`Percent, ${TALK_VOLUME.min} to ${TALK_VOLUME.max}.`),
    volumeBy: optional("Relative: -20 is quieter."),
  }),
  success: TalkVoiceSettings,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Change Talk's voice")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const TalkToolkit = Toolkit.make(TalkVoiceTool);
