import {
  ConnectionTransientError,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { createInternetCheck, internetCheckMode, requiresNetwork } from "./forkInternetCheck";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("names only an explicitly identified hop, never a guess during setup or credential renewal", () => {
  const timeout = { reason: "timeout", detail: "Timed out" } as const;
  expect(internetCheckMode(null)).toBe("internet");
  for (const reason of ["network", "timeout", "transport", "remote-unavailable"] as const) {
    expect(
      internetCheckMode(new ConnectionTransientError({ reason, detail: "Setup failed" })),
    ).toBe("internet");
  }
  for (const hop of ["server", "tunnel", "relay"] as const) {
    expect(internetCheckMode(new ConnectionTransientError({ ...timeout, hop }))).toBe(hop);
  }
  expect(
    internetCheckMode(new ConnectionTransientError({ ...timeout, httpStatus: 504 })),
  ).toBeNull();
  expect(
    internetCheckMode(new ConnectionTransientError({ ...timeout, failureCause: "tunnel_down" })),
  ).toBeNull();
  expect(
    internetCheckMode(new ConnectionTransientError({ ...timeout, reason: "approval-pending" })),
  ).toBeNull();
});

it("shares a bounded check, recovers with just one response, and stops on reconnect", async () => {
  vi.useFakeTimers();
  const request = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
  vi.stubGlobal("fetch", request);
  const check = createInternetCheck();
  const leave = check.subscribe(vi.fn());
  const reconnect = check.subscribe(vi.fn());
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0]?.[1]).toMatchObject({
    redirect: "follow",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  leave();
  await vi.advanceTimersByTimeAsync(3000);
  expect(check.getSnapshot()).toBe("failed");
  request.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(check.getSnapshot()).toBe("reachable");
  expect(request.mock.calls[3]?.[1].signal?.aborted).toBe(true);
  reconnect();
  expect(check.getSnapshot()).toBe("checking");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(request).toHaveBeenCalledTimes(4);
});

it("ignores a success that arrives after the last banner closed", async () => {
  vi.useFakeTimers();
  const late = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", () => late.promise);
  const check = createInternetCheck();
  const listener = vi.fn();
  const unsubscribe = check.subscribe(listener);
  unsubscribe();
  late.resolve(new Response());
  await vi.advanceTimersByTimeAsync(0);
  expect(check.getSnapshot()).toBe("checking");
  expect(listener).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("does not hang if network cancellation is unavailable", () => {
  vi.stubGlobal("AbortController", undefined);
  const check = createInternetCheck();
  const unsubscribe = check.subscribe(vi.fn());
  expect(check.getSnapshot()).toBe("failed");
  unsubscribe();
});

it("does not blame Wi-Fi when a loopback connection also has a remote route", () => {
  const host = { environmentId: EnvironmentId.make("local"), label: "Local" };
  const local = {
    target: new PrimaryConnectionTarget({
      ...host,
      httpBaseUrl: "http://localhost:3000",
      wsBaseUrl: "ws://localhost:3000",
    }),
    profile: Option.none(),
  };
  const relay = { target: new RelayConnectionTarget(host), profile: Option.none() };
  expect(requiresNetwork({ ...relay, enabled: true })).toBe(true);
  expect(requiresNetwork({ ...local, enabled: true, alternateRoutes: [relay] })).toBe(false);
});
