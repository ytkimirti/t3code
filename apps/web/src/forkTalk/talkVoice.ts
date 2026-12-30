import type { Speaker } from "./speaker";
import downloadingUrl from "./voice-downloading.mp3";
import failedUrl from "./voice-failed.mp3";

const RETRY_MS = 30_000;

/**
 * What Talk says when its voice cannot, recorded with that voice. The system's own voice would
 * bypass the microphone's echo cancellation, and Talk would answer itself.
 */
export const RECORDED = {
  downloading: {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- the words of an English recording
    text: "The voice is still downloading. I can hear you, and I will tell you when it is ready.",
    url: downloadingUrl,
  },
  failed: {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- the words of an English recording
    text: "The voice stopped working. I can still hear you.",
    url: failedUrl,
  },
} as const;

/** Gets the voice ready, trying until it is, and says once what is keeping it. */
export async function readyVoice(
  speaker: Speaker,
  ports: {
    /** Calls back when the voice has to be downloaded first. */
    readonly prepare: (onDownload: () => void) => Promise<void>;
    readonly onDownloading: (downloading: boolean) => void;
    readonly onError: (error: unknown) => void;
  },
  signal: AbortSignal,
) {
  const told = new Set<string>();
  const tell = (what: keyof typeof RECORDED) => {
    if (told.has(what)) return;
    told.add(what);
    speaker.sayRecorded(RECORDED[what].text, RECORDED[what].url);
  };
  while (!signal.aborted) {
    try {
      await ports.prepare(() => {
        speaker.off = true;
        ports.onDownloading(true);
        tell("downloading");
      });
      if (signal.aborted) return;
      ports.onDownloading(false);
      if (!speaker.off) return;
      speaker.off = false;
      speaker.say(
        speaker.canRepeat
          ? "The voice is ready. Say repeat to hear the last answer."
          : "The voice is ready.",
        { repeatable: false },
      );
      return;
    } catch (error) {
      if (signal.aborted) return;
      speaker.off = true;
      ports.onDownloading(false);
      ports.onError(error);
      tell("failed");
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}
