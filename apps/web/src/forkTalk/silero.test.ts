// oxlint-disable effecttsgo/node-builtin-import -- reads the checked-in weights once.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import { SileroVad, VAD_FRAME } from "./silero";

const RATE = 16_000;

/** Two seconds of a synthetic vowel, four syllables, between quiet. */
function vowels() {
  const out = new Float32Array(3 * RATE);
  const formants = [
    [700, 110],
    [1220, 120],
    [2600, 160],
  ] as const;
  let phase = 0;
  for (let i = 0; i < 2 * RATE; i++) {
    const t = i / RATE;
    const pitch = 120 + 20 * Math.sin(2 * Math.PI * 3 * t);
    phase += (2 * Math.PI * pitch) / RATE;
    let sample = 0;
    for (let harmonic = 1; harmonic * pitch < 4000; harmonic++) {
      let gain = 0;
      for (const [center, width] of formants)
        gain += 1 / (1 + ((harmonic * pitch - center) / width) ** 2);
      sample += (gain / harmonic ** 0.5) * Math.sin(harmonic * phase);
    }
    out[RATE / 2 + i] = 0.12 * sample * Math.max(0, Math.sin(2 * Math.PI * 2 * t));
  }
  return out;
}

/** What transcribe-cpp 0.6.0 gives for `vowels()` with silero-vad-v6.2-F32.gguf. */
const NATIVE = [
  0.002, 0.007, 0.009, 0.008, 0.006, 0.006, 0.006, 0.006, 0.005, 0.005, 0.005, 0.005, 0.005, 0.005,
  0.004, 0.074, 0.927, 0.958, 0.976, 0.963, 0.938, 0.916, 0.96, 0.774, 0.509, 0.204, 0.061, 0.022,
  0.014, 0.011, 0.01, 0.328, 0.816, 0.882, 0.892, 0.861, 0.805, 0.7, 0.713, 0.255, 0.17, 0.091,
  0.038, 0.02, 0.013, 0.01, 0.074, 0.673, 0.511, 0.378, 0.34, 0.257, 0.24, 0.322, 0.319, 0.137,
  0.075, 0.039, 0.022, 0.014,
];

const loadWeights = () => {
  const file = NodeFS.readFileSync(new URL("./silero-vad-v6.2.bin", import.meta.url));
  return new Float32Array(new Uint8Array(file).buffer);
};

it("scores frames as the native detector does, and the same again after a reset", () => {
  const vad = new SileroVad(loadWeights());
  const audio = vowels();
  for (let round = 0; round < 2; round++) {
    vad.reset();
    NATIVE.forEach((expected, frame) => {
      const start = frame * VAD_FRAME;
      expect(vad.score(audio.subarray(start, start + VAD_FRAME))).toBeCloseTo(expected, 2);
    });
  }
});

it("refuses a cut-off download", () => {
  expect(() => new SileroVad(new Float32Array(100))).toThrow("cut off");
});
