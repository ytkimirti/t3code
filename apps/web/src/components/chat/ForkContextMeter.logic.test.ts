import { expect, it } from "vite-plus/test";
import { readContext, rowsAt, tokensK } from "./ForkContextMeter.logic";

it("separates shortened results from preserved suffixes and whole-message compaction", () => {
  const history = readContext(
    JSON.stringify({
      rows: [
        { kind: "user", weight: 100, title: "Question" },
        { kind: "result", weight: 800, title: "Read file", pair: 1 },
        { kind: "assistant", weight: 100, title: "Answer" },
        { kind: "result", weight: 10, title: "Read file", pair: 1 },
        { kind: "summary", weight: 100, title: "" },
      ],
      calls: [
        { n: 1, used: 2000, keep: 0, add: [0, 1, 2] },
        { n: 3, used: 420, keep: 1, add: [3, [2, 1]], change: "edit" },
        { n: 5, used: 220, keep: 0, add: [4, [2, 1]], change: "compact" },
      ],
    }),
  )!;
  expect(history.calls[1]!.cuts).toMatchObject([
    { before: { tokens: 1600, origin: 1 }, after: { tokens: 20 } },
  ]);
  expect(history.calls[2]!.cuts.map((c) => c.before.kind)).toEqual(["user", "result"]);
  expect(rowsAt(history, 2).map((row) => row.origin)).toEqual([5, 1]);
  expect(rowsAt(history, 0).map((row) => tokensK(row.tokens, "en"))).toEqual([
    "0.2k",
    "1.6k",
    "0.2k",
  ]);
});

it("rejects broken deltas rather than attributing tokens to the wrong messages", () => {
  expect(
    readContext(JSON.stringify({ rows: [], calls: [{ n: 1, used: 12, keep: 0, add: [0] }] })),
  ).toBeNull();
  expect(readContext("{")).toBeNull();
});

it("keeps replacements even if the new output is the same size", () => {
  const history = readContext(
    JSON.stringify({
      rows: [0, 1].map(() => ({ kind: "result", weight: 100, title: "Check status", pair: 1 })),
      calls: [
        { n: 1, used: 100, keep: 0, add: [0] },
        { n: 2, used: 100, keep: 0, add: [1], change: "edit" },
      ],
    }),
  );
  expect(history?.calls[1]?.cuts).toMatchObject([
    { before: { tokens: 100 }, after: { tokens: 100 } },
  ]);
});
