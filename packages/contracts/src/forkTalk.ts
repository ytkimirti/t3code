import * as Schema from "effect/Schema";
import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const TALK_SPEED = { min: 1, max: 4, step: 0.25 } as const;
/** In percent of the computer's own volume. Not down to silence, which would sound like a crash. */
export const TALK_VOLUME = { min: 10, max: 100 } as const;
/** The voices of the model Talk speaks with, which come in the same download. */
export const TalkVoiceName = Schema.Literals([
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "M1",
  "M2",
  "M3",
  "M4",
  "M5",
]);
export type TalkVoiceName = typeof TalkVoiceName.Type;

export const TalkVoiceSettings = Schema.Struct({
  speed: Schema.Finite,
  voice: TalkVoiceName,
  volume: Schema.Finite,
});
export type TalkVoiceSettings = typeof TalkVoiceSettings.Type;

/** What to change; empty only reads. */
export const TalkVoiceChange = Schema.Struct({
  speed: Schema.optionalKey(Schema.Finite),
  speedBy: Schema.optionalKey(Schema.Finite),
  voice: Schema.optionalKey(TalkVoiceName),
  volume: Schema.optionalKey(Schema.Finite),
  volumeBy: Schema.optionalKey(Schema.Finite),
});
export type TalkVoiceChange = typeof TalkVoiceChange.Type;

/** Sent to the client that speaks for `threadId`, which keeps the settings and answers with them. */
export const TalkVoiceSubscribeInput = Schema.Struct({ threadId: ThreadId });
export const TalkVoiceRequest = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  change: TalkVoiceChange,
});
export type TalkVoiceRequest = typeof TalkVoiceRequest.Type;
export const TalkVoiceAnswer = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  settings: TalkVoiceSettings,
});
export type TalkVoiceAnswer = typeof TalkVoiceAnswer.Type;
