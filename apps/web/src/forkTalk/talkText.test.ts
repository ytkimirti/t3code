import { describe, expect, it } from "vite-plus/test";
import {
  finishedLength,
  firstSentence,
  isEcho,
  looksUnfinished,
  speechClips,
  talkCommand,
} from "./talkText";

describe("talkCommand", () => {
  it("matches a command only when it is the whole utterance", () => {
    expect(talkCommand("Stop.")).toEqual({ type: "stop" });
    expect(talkCommand("Okay, stop talking!")).toEqual({ type: "pause" });
    expect(talkCommand("Never mind.")).toEqual({ type: "cancel" });
    expect(talkCommand("I'm back.")).toEqual({ type: "wake" });
    expect(talkCommand("Stop the build on dev.")).toBeNull();
    expect(talkCommand("Cancel the meeting.")).toBeNull();
    expect(talkCommand("")).toBeNull();
  });

  it("reads speeds", () => {
    expect(talkCommand("Slower, please.")).toEqual({ type: "rate", change: -0.5 });
    expect(talkCommand("Speed 2.5")).toEqual({ type: "rate", to: 2.5 });
    expect(talkCommand("Set speed to three.")).toEqual({ type: "rate", to: 3 });
    expect(talkCommand("Speed 9x")).toEqual({ type: "rate", to: 4 });
    expect(talkCommand("Speed of the page is bad.")).toBeNull();
  });
});

describe("looksUnfinished", () => {
  it("waits longer after a trailing connector or no ending", () => {
    expect(looksUnfinished("Open the pull request and")).toBe(true);
    expect(looksUnfinished("Open the pull request, and.")).toBe(true);
    expect(looksUnfinished("I was thinking...")).toBe(true);
    expect(looksUnfinished("Open the pull request.")).toBe(false);
    expect(looksUnfinished("Is it done?")).toBe(false);
  });
});

describe("isEcho", () => {
  const spoken = "The build passed and the pull request is ready. Should I merge it now?";
  it("recognizes the voice's own sentence", () => {
    expect(isEcho("the build passed and the pull request is ready", spoken)).toBe(true);
    expect(isEcho("build passed the pull request ready", spoken)).toBe(true);
    expect(isEcho("the build passed", spoken)).toBe(true);
  });
  it("lets answers through", () => {
    expect(isEcho("yes merge it now", spoken)).toBe(false);
    expect(isEcho("merge it", spoken)).toBe(false);
    expect(isEcho("is the pull request green on every check", spoken)).toBe(false);
  });
});

describe("speechClips", () => {
  it("speaks the first sentence alone and groups the rest", () => {
    expect(speechClips("Done. It is merged. The deploy is live.")).toEqual([
      "Done.",
      "It is merged. The deploy is live.",
    ]);
  });
  it("drops markdown and empty text", () => {
    expect(speechClips("**Done** with [the page](https://example.com/x).")).toEqual([
      "Done with the page.",
    ]);
    expect(speechClips("```ts\nconst a = 1;\n```")).toEqual([]);
    expect(speechClips(" ")).toEqual([]);
  });
  it("splits a run-on sentence", () => {
    const clips = speechClips(`${"word ".repeat(200)}end.`);
    expect(clips.length).toBeGreaterThan(1);
    expect(Math.max(...clips.map((clip) => clip.length))).toBeLessThanOrEqual(440);
  });
});

describe("finishedLength", () => {
  it("holds back the sentence still being written", () => {
    expect(finishedLength("Looking now. Found tw", true)).toBe("Looking now. ".length);
    expect(finishedLength("Looking no", true)).toBe(0);
    expect(finishedLength("Looking no", false)).toBe(10);
    expect(finishedLength("Ran it.\n```sh\nls. a\n", true)).toBe("Ran it.\n".length);
  });
});

it("firstSentence keeps an announcement short", () => {
  expect(firstSentence("**Fixed.** The rest is long.")).toBe("Fixed.");
  expect(firstSentence("word ".repeat(100)).length).toBeLessThanOrEqual(241);
});
