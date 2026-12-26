import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import { resolveNextUnreadThreadKey, threadNeedsUser } from "./forkNextUnread";

const localEnvironmentId = EnvironmentId.make("environment-local");

describe("thread.nextUnread", () => {
  const now = "2026-06-20T02:00:00.000Z";
  const completed = (overrides: Partial<Parameters<typeof presentThreadShell>[1]> = {}) =>
    presentThreadShell(localEnvironmentId, {
      ...makeThreadFixture().source,
      latestRunId: RunId.make("run-done"),
      status: "completed",
      latestRunCompletedAt: DateTime.makeUnsafe("2026-06-20T01:00:00.000Z"),
      lastVisitedAt: DateTime.makeUnsafe("2026-06-20T00:59:00.000Z"),
      ...overrides,
    });

  it("counts unseen completions but not parked, seen, or working threads", () => {
    expect(threadNeedsUser(completed(), undefined, now)).toBe(true);
    expect(
      threadNeedsUser(
        completed({ lastVisitedAt: DateTime.makeUnsafe("2026-06-20T01:30:00.000Z") }),
        undefined,
        now,
      ),
    ).toBe(false);
    expect(
      threadNeedsUser(
        completed({
          settledOverride: "settled",
          settledAt: DateTime.makeUnsafe("2026-06-20T01:10:00.000Z"),
        }),
        undefined,
        now,
      ),
    ).toBe(false);
    expect(
      threadNeedsUser(
        completed({ snoozedUntil: DateTime.makeUnsafe("2026-06-21T00:00:00.000Z") }),
        undefined,
        now,
      ),
    ).toBe(false);
    expect(threadNeedsUser(completed({ status: "running" }), undefined, now)).toBe(false);
    const readyPlan = {
      ...completed(),
      interactionMode: "plan" as const,
      hasActionableProposedPlan: true,
    };
    expect(threadNeedsUser(readyPlan, undefined, now)).toBe(true);
    expect(
      threadNeedsUser({ ...readyPlan, lastVisitedAt: "2026-06-20T01:30:00.000Z" }, undefined, now),
    ).toBe(false);
  });

  it("picks the next unread thread after the current one and wraps around", () => {
    const unread = new Set(["a", "c", "e"]);
    const next = (currentThreadKey: string | null) =>
      resolveNextUnreadThreadKey({
        threadKeys: ["a", "b", "c", "d", "e"],
        currentThreadKey,
        isUnread: (key) => unread.has(key),
      });
    expect(next("c")).toBe("e");
    expect(next("e")).toBe("a");
    expect(next("b")).toBe("c");
    expect(next(null)).toBe("a");
    expect(next("gone")).toBe("a");
    unread.clear();
    unread.add("c");
    expect(next("c")).toBeNull();
  });
});
