import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  isSpeechModelBusyError,
  prewarmEnvironmentSpeech,
  transcribeEnvironmentPcm,
} from "@t3tools/client-runtime/voice-input";
import { encodeSpeechPcm16, resolveSpeechVocabulary } from "@t3tools/shared/speech";
import { getClientSettings } from "../hooks/useSettings";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";

const BUSY_RETRY_MS = 250;
const TIMEOUT_MS = 2 * 60_000;

export type LocalSpeech = {
  readonly prewarm: () => void;
  readonly transcribe: (samples: Float32Array, signal: AbortSignal) => Promise<string>;
};

// The environment refuses overlapping transcriptions, so recordings take turns here.
let last: Promise<unknown> = Promise.resolve();

/** Runs `request` after the earlier ones, retrying while upstream dictation holds the model. */
export function speechTurn(
  request: (signal: AbortSignal) => Promise<string>,
  cancelled: AbortSignal,
  retryMs = BUSY_RETRY_MS,
): Promise<string> {
  const turn = last.then(async () => {
    const signal = AbortSignal.any([cancelled, AbortSignal.timeout(TIMEOUT_MS)]);
    for (;;) {
      signal.throwIfAborted();
      try {
        return (await request(signal)).trim();
      } catch (error) {
        if (!isSpeechModelBusyError(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryMs));
      }
    }
  });
  last = turn.catch(() => undefined);
  return turn;
}

/** The speech model of the environment on this Mac. */
export const localSpeech = (prepared: PreparedConnection): LocalSpeech => ({
  prewarm: () => prewarmEnvironmentSpeech(prepared, runEnvironmentSpeech, () => true),
  transcribe: (samples, cancelled) =>
    speechTurn(async (signal) => {
      const settings = getClientSettings();
      const { speechCustomWords } = resolveSpeechVocabulary({
        personal: settings.speechCustomWords,
        project: [],
        hints: [],
      });
      const result = await runEnvironmentSpeech(
        transcribeEnvironmentPcm(
          prepared,
          { s16le: encodeSpeechPcm16(samples) },
          {
            speechLanguage: settings.speechLanguage,
            speechTranslateToEnglish: settings.speechTranslateToEnglish,
            speechCustomWords,
            speechRemoveFillerWords: settings.speechRemoveFillerWords,
            speechSilenceFiltering: settings.speechSilenceFiltering,
          },
          () => !signal.aborted,
        ),
        { signal },
      );
      return result.text;
    }, cancelled),
});
