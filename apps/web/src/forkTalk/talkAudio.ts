import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  downloadSpeechSynthesisModel,
  getSpeechSynthesisModels,
  prepareSpeechSynthesis,
  startSpeechSynthesis,
} from "@t3tools/client-runtime/voice-input";

import { chooseRecordingMicrophone } from "../speech/browserMicrophones";
import workletUrl from "../speech/pcmWorklet.ts?worker&url";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import weightsUrl from "./silero-vad-v6.2.bin?url";
import { SileroVad } from "./silero";
import type { ClipPlayer } from "./speaker";
import type { TalkTone } from "./talkEngine";

/**
 * Of the local voices, the easiest to understand at 3x: played that fast, a recognizer misheard
 * 2.5% of its words against 1.5% at normal speed. Asking the model itself to speak faster garbles
 * it, so clips are made at normal speed and the player speeds them up.
 */
const VOICE = { model: "supertonic-3", voice: "M2", speed: 1, language: "en" } as const;

export async function loadSpeechDetector(): Promise<SileroVad> {
  const response = await fetch(weightsUrl);
  if (!response.ok) throw new Error("The speech detector did not load.");
  return new SileroVad(new Float32Array(await response.arrayBuffer()));
}

/** Loads the voice, downloading it the first time. */
export async function prepareTalkVoice(
  prepared: PreparedConnection,
  signal: AbortSignal,
  onDownload: () => void,
) {
  const catalog = await runEnvironmentSpeech(getSpeechSynthesisModels(prepared, "local"), {
    signal,
  });
  const model = catalog.models.find((entry) => entry.id === VOICE.model);
  if (!model) throw new Error("This computer cannot run the voice.");
  if (model.install && model.install.state !== "installed") {
    onDownload();
    await runEnvironmentSpeech(downloadSpeechSynthesisModel(prepared, VOICE.model), { signal });
  }
  await runEnvironmentSpeech(prepareSpeechSynthesis(prepared, VOICE.model), { signal });
}

/** One clip of speech as an object URL. */
export async function synthesizeClip(
  prepared: PreparedConnection,
  text: string,
  signal: AbortSignal,
) {
  const { url } = await runEnvironmentSpeech(
    startSpeechSynthesis(prepared, "local", { ...VOICE, text }),
    { signal },
  );
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`The voice answered ${response.status}.`);
  return URL.createObjectURL(await response.blob());
}

export function createClipPlayer(audio = new Audio()): ClipPlayer {
  let finish: (() => void) | null = null;
  audio.preservesPitch = true;
  return {
    play: (url, rate) =>
      new Promise<void>((resolve, reject) => {
        const settle = (error?: Error) => {
          if (finish !== done) return;
          finish = null;
          audio.onended = audio.onerror = null;
          if (error) reject(error);
          else resolve();
        };
        const done = () => settle();
        finish = done;
        audio.onended = done;
        audio.onerror = () => settle(new Error("The voice could not be played."));
        audio.src = url;
        audio.defaultPlaybackRate = audio.playbackRate = rate;
        audio.play().catch((error: unknown) => {
          // `pause` before the clip began rejects `play`; `resume` starts it again.
          if (error instanceof DOMException && error.name === "AbortError") return;
          settle(error instanceof Error ? error : new Error(String(error)));
        });
      }),
    pause: () => audio.pause(),
    resume: () => {
      if (finish) void audio.play().catch(() => {});
    },
    stop: () => {
      audio.pause();
      finish?.();
    },
    setRate: (rate) => {
      audio.defaultPlaybackRate = audio.playbackRate = rate;
    },
  };
}

/** [frequency, start, length] in Hz and seconds, with each tone's loudness. */
const TONES: Readonly<
  Record<TalkTone, { gain: number; notes: ReadonlyArray<readonly [number, number, number]> }>
> = {
  listen: {
    gain: 0.12,
    notes: [
      [520, 0, 0.09],
      [780, 0.09, 0.14],
    ],
  },
  sent: { gain: 0.08, notes: [[880, 0, 0.06]] },
  working: { gain: 0.04, notes: [[330, 0, 0.08]] },
  sleep: {
    gain: 0.12,
    notes: [
      [780, 0, 0.09],
      [520, 0.09, 0.14],
    ],
  },
  error: {
    gain: 0.12,
    notes: [
      [240, 0, 0.12],
      [200, 0.14, 0.18],
    ],
  },
};

export function playTone(context: AudioContext, tone: TalkTone) {
  const { gain, notes } = TONES[tone];
  for (const [frequency, start, length] of notes) {
    const at = context.currentTime + start;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.frequency.value = frequency;
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(gain, at + 0.01);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(envelope).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + length);
  }
}

export interface OpenMicrophone {
  readonly context: AudioContext;
  readonly close: () => void;
}

/**
 * Opens the user's preferred microphone for hands-free use. Echo cancellation takes the voice
 * back out, so it can keep listening while it speaks.
 */
export async function openTalkMicrophone(input: {
  readonly onAudio: (chunk: Float32Array) => void;
  readonly onLost: () => void;
}): Promise<OpenMicrophone> {
  const deviceId = await chooseRecordingMicrophone();
  const processing = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const open = (audio: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ audio });
  const stream = await (deviceId
    ? open({ ...processing, deviceId: { exact: deviceId } }).catch(() => open(processing))
    : open(processing));
  const context = new AudioContext();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };
  const lost = () => {
    if (closed) return;
    close();
    input.onLost();
  };
  try {
    await context.audioWorklet.addModule(workletUrl);
    const worklet = new AudioWorkletNode(context, "t3-pcm-capture", { channelCount: 1 });
    worklet.port.onmessage = ({ data }: MessageEvent<Float32Array | number | string>) => {
      if (!closed && data instanceof Float32Array) input.onAudio(data);
    };
    worklet.onprocessorerror = lost;
    context.createMediaStreamSource(stream).connect(worklet);
    // The processor puts out silence; the connection keeps it running.
    worklet.connect(context.destination);
    await context.resume();
    for (const track of stream.getTracks()) track.addEventListener("ended", lost, { once: true });
    context.addEventListener("statechange", () => {
      if (context.state !== "running") lost();
    });
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
    worklet.port.postMessage("start");
    return { context, close };
  } catch (error) {
    close();
    throw error;
  }
}
