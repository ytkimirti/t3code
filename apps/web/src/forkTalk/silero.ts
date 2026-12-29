/**
 * Fork: Silero VAD v6.2 (MIT, github.com/snakers4/silero-vad) at 16 kHz in plain TypeScript, so
 * Talk hears speech start in the browser without a request per frame. The weights are the F32
 * tensors of handy-computer's GGUF conversion, in file order.
 */
export const VAD_FRAME = 512;
const CONTEXT = 64;
const PAD = 64;
const FFT = 256;
const HOP = 128;
const STEPS = 4;
const BINS = 129;
const HIDDEN = 128;
/** [channels in, channels out, stride] of the encoder's kernel-3 convolutions. */
const ENCODER = [
  [BINS, 128, 1],
  [128, 64, 2],
  [64, 64, 2],
  [64, HIDDEN, 1],
] as const;

const WEIGHT_COUNT =
  2 * BINS * FFT +
  ENCODER.reduce((sum, [from, to]) => sum + 3 * from * to + to, 0) +
  4 * HIDDEN * HIDDEN * 2 +
  4 * HIDDEN * 2 +
  HIDDEN +
  1;

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

/** One microphone stream: `score` takes consecutive 512-sample frames and keeps their history. */
export class SileroVad {
  private readonly stft: Float32Array;
  private readonly encoder: ReadonlyArray<{ weight: Float32Array; bias: Float32Array }>;
  private readonly inputWeight: Float32Array;
  private readonly stateWeight: Float32Array;
  private readonly inputBias: Float32Array;
  private readonly stateBias: Float32Array;
  private readonly headWeight: Float32Array;
  private readonly headBias: number;
  private readonly window = new Float32Array(CONTEXT + VAD_FRAME + PAD);
  private hidden = new Float32Array(HIDDEN);
  private cell = new Float32Array(HIDDEN);
  private readonly gates = new Float32Array(4 * HIDDEN);

  constructor(weights: Float32Array) {
    // The GGUF pads each tensor to 32 bytes; only the last, one float long, has padding.
    if (weights.length < WEIGHT_COUNT)
      throw new Error("The speech detector's weights are cut off.");
    let at = 0;
    const take = (count: number) => weights.subarray(at, (at += count));
    this.stft = take(2 * BINS * FFT);
    this.encoder = ENCODER.map(([from, to]) => ({ weight: take(3 * from * to), bias: take(to) }));
    this.inputWeight = take(4 * HIDDEN * HIDDEN);
    this.stateWeight = take(4 * HIDDEN * HIDDEN);
    this.inputBias = take(4 * HIDDEN);
    this.stateBias = take(4 * HIDDEN);
    this.headWeight = take(HIDDEN);
    this.headBias = take(1)[0]!;
  }

  reset() {
    this.window.fill(0);
    this.hidden.fill(0);
    this.cell.fill(0);
  }

  /** The probability that `frame` holds speech. */
  score(frame: Float32Array): number {
    const { window } = this;
    window.copyWithin(0, VAD_FRAME, VAD_FRAME + CONTEXT);
    window.set(frame.subarray(0, VAD_FRAME), CONTEXT);
    const end = CONTEXT + VAD_FRAME;
    for (let i = 0; i < PAD; i++) window[end + i] = window[end - 2 - i]!;

    let features = this.spectrum();
    let steps = STEPS;
    ENCODER.forEach(([from, to, stride], layer) => {
      const { weight, bias } = this.encoder[layer]!;
      features = convolve(features, steps, from, to, stride, weight, bias);
      steps = Math.ceil(steps / stride);
    });
    return this.recur(features);
  }

  /** Magnitudes as [bin][step]. */
  private spectrum(): Float32Array {
    const { stft, window } = this;
    const out = new Float32Array(BINS * STEPS);
    for (let bin = 0; bin < BINS; bin++) {
      const real = bin * FFT;
      const imaginary = (BINS + bin) * FFT;
      for (let step = 0; step < STEPS; step++) {
        const start = step * HOP;
        let re = 0;
        let im = 0;
        for (let i = 0; i < FFT; i++) {
          const sample = window[start + i]!;
          re += stft[real + i]! * sample;
          im += stft[imaginary + i]! * sample;
        }
        out[bin * STEPS + step] = Math.sqrt(re * re + im * im);
      }
    }
    return out;
  }

  private recur(input: Float32Array): number {
    const { gates, hidden, cell } = this;
    for (let row = 0; row < 4 * HIDDEN; row++) {
      let sum = this.inputBias[row]! + this.stateBias[row]!;
      const offset = row * HIDDEN;
      for (let i = 0; i < HIDDEN; i++) {
        sum +=
          this.inputWeight[offset + i]! * input[i]! + this.stateWeight[offset + i]! * hidden[i]!;
      }
      gates[row] = sum;
    }
    let logit = this.headBias;
    for (let i = 0; i < HIDDEN; i++) {
      // Gate order: input, forget, candidate, output.
      const next =
        sigmoid(gates[HIDDEN + i]!) * cell[i]! +
        sigmoid(gates[i]!) * Math.tanh(gates[2 * HIDDEN + i]!);
      cell[i] = next;
      hidden[i] = sigmoid(gates[3 * HIDDEN + i]!) * Math.tanh(next);
      logit += this.headWeight[i]! * Math.max(0, hidden[i]!);
    }
    return sigmoid(logit);
  }
}

/** A kernel-3, padding-1 convolution over [channel][step], then ReLU. */
function convolve(
  input: Float32Array,
  steps: number,
  from: number,
  to: number,
  stride: number,
  weight: Float32Array,
  bias: Float32Array,
): Float32Array {
  const outSteps = Math.ceil(steps / stride);
  const out = new Float32Array(to * outSteps);
  for (let channel = 0; channel < to; channel++) {
    for (let step = 0; step < outSteps; step++) {
      let sum = bias[channel]!;
      const center = step * stride;
      for (let source = 0; source < from; source++) {
        const kernel = (channel * from + source) * 3;
        const row = source * steps;
        if (center > 0) sum += weight[kernel]! * input[row + center - 1]!;
        sum += weight[kernel + 1]! * input[row + center]!;
        if (center + 1 < steps) sum += weight[kernel + 2]! * input[row + center + 1]!;
      }
      out[channel * outSteps + step] = sum > 0 ? sum : 0;
    }
  }
  return out;
}
