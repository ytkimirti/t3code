import { expect, it, vi } from "vite-plus/test";
import { type ClipPlayer, Speaker } from "./speaker";

/** Lets every promise already resolved run its continuations. */
async function settle() {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

function setup() {
  const played: string[] = [];
  const released: string[] = [];
  let end: (() => void) | null = null;
  const player = {
    play: vi.fn((url: string) => {
      played.push(url);
      return new Promise<void>((resolve) => (end = resolve));
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(() => end?.()),
    setRate: vi.fn(),
  } satisfies ClipPlayer;
  const synthesize = vi.fn(async (text: string, _signal: AbortSignal) => text);
  const onError = vi.fn();
  const speaker = new Speaker(
    { player, synthesize, release: (url) => released.push(url), onChange: () => {}, onError },
    3,
  );
  const finishClip = async () => {
    end?.();
    await settle();
  };
  return { speaker, player, played, released, synthesize, onError, finishClip };
}

it("plays clips in order at the chosen rate and frees each one", async () => {
  const { speaker, player, played, released, finishClip } = setup();
  speaker.say("One. Two. Three.");
  await settle();
  expect(played).toEqual(["One."]);
  expect(player.play).toHaveBeenCalledWith("One.", 3);
  await finishClip();
  expect(played).toEqual(["One.", "Two. Three."]);
  expect(speaker.busy).toBe(true);
  await finishClip();
  expect(speaker.busy).toBe(false);
  expect(released).toEqual(played);
});

it("holds the next clip while paused", async () => {
  const { speaker, played, finishClip } = setup();
  speaker.say("One. Two.");
  await settle();
  speaker.pause();
  await finishClip();
  expect(played).toEqual(["One."]);
  speaker.resume();
  await settle();
  expect(played).toEqual(["One.", "Two."]);
});

it("forgets everything on stop, even while paused, and can speak again", async () => {
  const { speaker, played } = setup();
  speaker.say("One. Two.");
  await settle();
  speaker.pause();
  speaker.stop();
  speaker.resume();
  await settle();
  expect(speaker.busy).toBe(false);
  speaker.say("New.");
  await settle();
  expect(played).toEqual(["One.", "New."]);
});

it("skips one message and goes on with the next", async () => {
  const { speaker, played } = setup();
  speaker.say("One. ", { part: "a" });
  speaker.say("Still one. ", { part: "a" });
  speaker.say("Two.", { part: "b" });
  await settle();
  speaker.skip();
  await settle();
  expect(played).toEqual(["One.", "Two."]);
});

it("repeats a message that came in pieces, not the remark after it", async () => {
  const { speaker, played, finishClip } = setup();
  speaker.say("One. ", { part: "a" });
  speaker.say("Two. ", { part: "a" });
  speaker.say("Speed 3.", { repeatable: false });
  await settle();
  for (let i = 0; i < 3; i++) await finishClip();
  speaker.repeat();
  await settle();
  await finishClip();
  expect(played).toEqual(["One.", "Two.", "Speed 3.", "One.", "Two."]);
});

it("reports a voice that fails instead of going silent", async () => {
  const { speaker, synthesize, onError } = setup();
  synthesize.mockRejectedValueOnce(new Error("no model"));
  speaker.say("One. Two.");
  await settle();
  expect(onError).toHaveBeenCalledOnce();
  expect(speaker.busy).toBe(false);
});

it("reports a broken voice once, until it has spoken again", async () => {
  const { speaker, synthesize, onError, finishClip } = setup();
  synthesize.mockRejectedValueOnce(new Error("one")).mockRejectedValueOnce(new Error("two"));
  speaker.say("One.");
  await settle();
  speaker.say("Two.");
  await settle();
  expect(onError.mock.calls.map(([, repeated]) => repeated)).toEqual([false, true]);
  speaker.say("Three.");
  await settle();
  await finishClip();
  synthesize.mockRejectedValueOnce(new Error("four"));
  speaker.say("Four.");
  await settle();
  expect(onError).toHaveBeenLastCalledWith(expect.any(Error), false);
});

it("plays a recording like speech, though the voice is off", async () => {
  const { speaker, player, synthesize, released, played, finishClip } = setup();
  speaker.off = true;
  speaker.sayRecorded("It broke.", "broke.mp3");
  await settle();
  expect(player.play).toHaveBeenCalledWith("broke.mp3", 3);
  expect(speaker.recentText).toBe("It broke.");
  speaker.pause();
  expect(player.pause).toHaveBeenCalled();
  speaker.resume();
  await finishClip();
  expect(speaker.busy).toBe(false);
  expect(synthesize).not.toHaveBeenCalled();
  expect(released).toEqual([]);
  expect(played).toEqual(["broke.mp3"]);
});

it("keeps what it could not say while off for repeat", async () => {
  const { speaker, synthesize, played } = setup();
  speaker.off = true;
  speaker.say("The answer.");
  await settle();
  expect(speaker.busy).toBe(false);
  expect(synthesize).not.toHaveBeenCalled();
  speaker.off = false;
  speaker.repeat();
  await settle();
  expect(played).toEqual(["The answer."]);
});

it("a new voice is heard from the next clip, not in the one playing", async () => {
  const { speaker, played, released, synthesize, finishClip } = setup();
  let voice = "old";
  synthesize.mockImplementation(async (text) => `${voice}: ${text}`);
  speaker.say("One. Two.");
  await settle();
  voice = "new";
  speaker.revoice();
  await settle();
  await finishClip();
  expect(played).toEqual(["old: One.", "new: Two."]);
  await finishClip();
  expect(released.toSorted()).toEqual(["new: Two.", "old: One.", "old: Two."]);
  expect(speaker.busy).toBe(false);
});

it("a new voice replaces a clip still waiting to play", async () => {
  const { speaker, played, synthesize } = setup();
  let voice = "old";
  synthesize.mockImplementation(async (text) => `${voice}: ${text}`);
  speaker.pause();
  speaker.say("One.");
  await settle();
  voice = "new";
  speaker.revoice();
  speaker.resume();
  await settle();
  expect(played).toEqual(["new: One."]);
});
