import { describe, expect, it } from "@effect/vitest";

import { forkCheckpointsEnabled } from "./forkCheckpoints.ts";

describe("forkCheckpointsEnabled", () => {
  it("is off by default", () => {
    expect(forkCheckpointsEnabled({})).toBe(false);
  });

  it("turns on only for on", () => {
    expect(forkCheckpointsEnabled({ T3CODE_FORK_CHECKPOINTS: "on" })).toBe(true);
    expect(forkCheckpointsEnabled({ T3CODE_FORK_CHECKPOINTS: " ON " })).toBe(true);
    expect(forkCheckpointsEnabled({ T3CODE_FORK_CHECKPOINTS: "off" })).toBe(false);
    expect(forkCheckpointsEnabled({ T3CODE_FORK_CHECKPOINTS: "1" })).toBe(false);
  });
});
