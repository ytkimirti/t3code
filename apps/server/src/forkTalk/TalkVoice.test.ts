import { expect, it } from "@effect/vitest";
import type { TalkVoiceSettings } from "@t3tools/contracts/forkTalk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as TalkVoice from "./TalkVoice.ts";

const settings: TalkVoiceSettings = { speed: 1, voice: "M2", volume: 100 };

it.effect("asks the newest client of the thread and returns what it answers", () =>
  Effect.gen(function* () {
    const voice = yield* TalkVoice.TalkVoice;
    const answerAs = (speed: number) =>
      voice.listen("talk").pipe(
        Stream.runForEach(({ requestId, change }) =>
          voice.answer({ requestId, settings: { ...settings, speed: change.speed ?? speed } }),
        ),
        Effect.forkChild({ startImmediately: true }),
      );
    yield* answerAs(2);
    const newest = yield* answerAs(3);
    expect(yield* voice.change("talk", {})).toEqual({ ...settings, speed: 3 });
    expect(
      yield* Effect.all(
        [voice.change("talk", { speed: 1.5 }), voice.change("talk", { speed: 4 })],
        {
          concurrency: 2,
        },
      ),
    ).toEqual([
      { ...settings, speed: 1.5 },
      { ...settings, speed: 4 },
    ]);
    yield* Fiber.interrupt(newest);
    expect(yield* voice.change("talk", {})).toEqual({ ...settings, speed: 2 });
    expect(yield* voice.change("another", { speed: 1 })).toBe("not-talking");
  }),
);

it.effect("gives up on a client that does not answer, and forgets one that left", () =>
  Effect.gen(function* () {
    const voice = yield* TalkVoice.TalkVoice;
    const silent = yield* voice
      .listen("silent")
      .pipe(Stream.runDrain, Effect.forkChild({ startImmediately: true }));
    const change = yield* voice
      .change("silent", { speed: 1 })
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("5 seconds");
    expect(yield* Fiber.join(change)).toBe("no-answer");
    yield* Fiber.interrupt(silent);
    expect(yield* voice.change("silent", { speed: 1 })).toBe("not-talking");
  }),
);
