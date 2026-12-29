import { expect, it } from "vite-plus/test";
import { FRAME_MS, SpeechTracker } from "./speechTracker";

/** Scores a frame by its first sample, so tests write probabilities as audio. */
const scorer = { score: (frame: Float32Array) => frame[0]!, reset: () => {} };
const frames = (probability: number, count: number) =>
  new Float32Array(512 * count).fill(probability);

it("starts on sustained speech, keeps the audio before it and drops the quiet after", () => {
  const tracker = new SpeechTracker(scorer);
  tracker.push(frames(0.1, 20));
  tracker.push(frames(0.9, 2));
  expect(tracker.active).toBe(false);
  tracker.push(frames(0.9, 8));
  expect(tracker.active).toBe(true);
  expect(tracker.voicedMs).toBe(10 * FRAME_MS);
  tracker.push(frames(0.1, 40));
  expect(tracker.quietMs).toBe(40 * FRAME_MS);
  // 9 frames of preroll (3 of them speech), 7 more of speech, 9 of quiet.
  expect(tracker.audio().length / 512).toBe(9 + 7 + 9);
});

it("ignores a click", () => {
  const tracker = new SpeechTracker(scorer);
  for (let i = 0; i < 10; i++) {
    tracker.push(frames(0.9, 1));
    tracker.push(frames(0.1, 5));
  }
  expect(tracker.active).toBe(false);
});

it("splits any chunk size into frames and starts afresh after clear", () => {
  const tracker = new SpeechTracker(scorer);
  const audio = frames(0.9, 10);
  for (let at = 0; at < audio.length; at += 1600) tracker.push(audio.subarray(at, at + 1600));
  expect(tracker.voicedMs).toBe(10 * FRAME_MS);
  tracker.clear();
  expect(tracker.active).toBe(false);
  expect(tracker.voicedMs).toBe(0);
  tracker.push(frames(0.1, 3));
  expect(tracker.quietMs).toBe(3 * FRAME_MS);
});

it("wants more proof of speech while the voice plays", () => {
  const tracker = new SpeechTracker(scorer);
  tracker.overVoice = true;
  tracker.push(frames(0.55, 20));
  tracker.push(frames(0.9, 5));
  expect(tracker.active).toBe(false);
  tracker.push(frames(0.9, 1));
  expect(tracker.active).toBe(true);
});
