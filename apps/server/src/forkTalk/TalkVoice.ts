// oxlint-disable effecttsgo/node-builtin-import -- request ids are made where no Crypto service is provided
import type {
  TalkVoiceAnswer,
  TalkVoiceChange,
  TalkVoiceRequest,
  TalkVoiceSettings,
} from "@t3tools/contracts/forkTalk";
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

const ANSWER_TIMEOUT = "5 seconds";

function make() {
  const speakers = new Map<string, Set<Queue.Queue<TalkVoiceRequest>>>();
  const waiting = new Map<string, Deferred.Deferred<TalkVoiceSettings>>();
  // A client reads the newest request only, so the next one waits for its answer.
  const oneAtATime = Semaphore.makeUnsafe(1);
  return {
    listen: (threadId: string): Stream.Stream<TalkVoiceRequest> =>
      Stream.unwrap(
        Effect.acquireRelease(
          Effect.gen(function* () {
            const queue = yield* Queue.unbounded<TalkVoiceRequest>();
            const queues = speakers.get(threadId) ?? new Set();
            speakers.set(threadId, queues.add(queue));
            return queue;
          }),
          (queue) =>
            Effect.suspend(() => {
              const queues = speakers.get(threadId);
              queues?.delete(queue);
              if (queues?.size === 0) speakers.delete(threadId);
              return Queue.shutdown(queue);
            }),
        ).pipe(Effect.map(Stream.fromQueue)),
      ),
    answer: ({ requestId, settings }: TalkVoiceAnswer) =>
      Effect.suspend(() => {
        const asked = waiting.get(requestId);
        return asked === undefined ? Effect.void : Deferred.succeed(asked, settings);
      }).pipe(Effect.asVoid),
    change: Effect.fn("TalkVoice.change")(function* (threadId: string, change: TalkVoiceChange) {
      // A connection that dropped can linger; the newest is the one speaking.
      const speaker = [...(speakers.get(threadId) ?? [])].at(-1);
      if (speaker === undefined) return "not-talking" as const;
      const requestId = NodeCrypto.randomUUID();
      const asked = yield* Deferred.make<TalkVoiceSettings>();
      waiting.set(requestId, asked);
      yield* Queue.offer(speaker, { requestId, change });
      const answer = yield* Deferred.await(asked).pipe(
        Effect.timeoutOption(ANSWER_TIMEOUT),
        Effect.ensuring(Effect.sync(() => waiting.delete(requestId))),
      );
      return Option.getOrElse(answer, () => "no-answer" as const);
    }, oneAtATime.withPermits(1)),
  };
}

/**
 * Carries an agent's change of Talk's voice to the client that speaks for its thread. The client
 * owns the settings, so what it answers is what is in effect.
 */
export class TalkVoice extends Context.Reference<ReturnType<typeof make>>("t3/forkTalk/TalkVoice", {
  defaultValue: make,
}) {}
