import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import { expect, it, vi } from "vite-plus/test";
import { speechTurn } from "./forkTranscribe";

const { signal } = new AbortController();

it("runs one transcription at a time and carries on after a failure", async () => {
  const first = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  const second = vi.fn(async () => " second ");
  const failed = speechTurn(() => {
    started.resolve();
    return first.promise;
  }, signal);
  const next = speechTurn(second, signal);
  await started.promise;
  expect(second).not.toHaveBeenCalled();
  first.reject(new Error("offline"));
  await expect(failed).rejects.toThrow("offline");
  expect(await next).toBe("second");
});

it("waits while other dictation holds the model", async () => {
  const busy = new EnvironmentRequestInvalidError({
    code: "invalid_request",
    reason: "speech_busy",
    traceId: "trace",
  });
  const request = vi.fn(async () => "after").mockRejectedValueOnce(busy);
  expect(await speechTurn(request, signal, 0)).toBe("after");
  expect(request).toHaveBeenCalledTimes(2);
});
