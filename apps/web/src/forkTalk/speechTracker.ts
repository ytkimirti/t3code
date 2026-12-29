import { VAD_FRAME } from "./silero";

const RATE = 16_000;
export const FRAME_MS = (VAD_FRAME / RATE) * 1000;
/** Speech goes on above this, a lower bar than it starts at. */
const CONTINUE = 0.35;
/** Speech starts when `frames` of the last `within` reach `probability`. */
const START = { frames: 3, within: 4, probability: 0.5 };
/** While the voice plays, what echo cancellation leaves of it must not count as the user. */
const START_OVER_VOICE = { frames: 6, within: 8, probability: 0.6 };
const PREROLL_FRAMES = Math.round(300 / FRAME_MS);
/** Quiet kept after the last word, so its ending is not cut. */
const TAIL_FRAMES = Math.round(300 / FRAME_MS);

export interface SpeechScorer {
  score(frame: Float32Array): number;
  reset(): void;
}

/**
 * Follows one microphone stream: whether the user is in an utterance, how long they have been
 * quiet, and the audio of the utterance so far. Audio is the clock, so a late timer changes nothing.
 */
export class SpeechTracker {
  private readonly scorer: SpeechScorer;
  private readonly partial = new Float32Array(VAD_FRAME);
  private filled = 0;
  private recent: number[] = [];
  private preroll: Float32Array[] = [];
  private frames: Float32Array[] = [];
  private lastVoiced = 0;
  private voiced = 0;
  private quiet = Number.POSITIVE_INFINITY;
  /** True from the start of speech until `clear`. */
  active = false;
  /** Set while the voice is audible. */
  overVoice = false;

  constructor(scorer: SpeechScorer) {
    this.scorer = scorer;
  }

  /** Milliseconds since the last frame with speech, in or out of an utterance. */
  get quietMs() {
    return this.quiet * FRAME_MS;
  }

  /** Speech heard in this utterance; unchanged means nothing was added since. */
  get voicedMs() {
    return this.voiced * FRAME_MS;
  }

  get audioMs() {
    return this.frames.length * FRAME_MS;
  }

  push(chunk: Float32Array) {
    let offset = 0;
    while (offset < chunk.length) {
      const take = Math.min(VAD_FRAME - this.filled, chunk.length - offset);
      this.partial.set(chunk.subarray(offset, offset + take), this.filled);
      this.filled += take;
      offset += take;
      if (this.filled < VAD_FRAME) return;
      this.filled = 0;
      this.frame(this.partial.slice());
    }
  }

  private frame(samples: Float32Array) {
    const probability = this.scorer.score(samples);
    if (this.active) {
      this.frames.push(samples);
      if (probability >= CONTINUE) {
        this.voiced++;
        this.lastVoiced = this.frames.length;
        this.quiet = 0;
      } else this.quiet++;
      return;
    }
    this.quiet++;
    this.preroll.push(samples);
    if (this.preroll.length > PREROLL_FRAMES) this.preroll.shift();
    const start = this.overVoice ? START_OVER_VOICE : START;
    this.recent.push(probability);
    if (this.recent.length > START_OVER_VOICE.within) this.recent.shift();
    const loud = this.recent
      .slice(-start.within)
      .filter((recent) => recent >= start.probability).length;
    if (loud < start.frames) return;
    this.active = true;
    this.frames = this.preroll;
    this.preroll = [];
    this.recent = [];
    this.voiced = loud;
    this.lastVoiced = this.frames.length;
    this.quiet = 0;
  }

  /** The utterance so far, without the quiet after it. */
  audio(): Float32Array {
    const end = Math.min(this.frames.length, this.lastVoiced + TAIL_FRAMES);
    const out = new Float32Array(end * VAD_FRAME);
    for (let i = 0; i < end; i++) out.set(this.frames[i]!, i * VAD_FRAME);
    return out;
  }

  /** Ends the utterance. The next one starts with new speech; the quiet clock keeps running. */
  clear() {
    this.active = false;
    this.frames = [];
    this.preroll = [];
    this.recent = [];
    this.voiced = 0;
    this.lastVoiced = 0;
  }
}
