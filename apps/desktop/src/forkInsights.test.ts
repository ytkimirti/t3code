import { expect, it } from "vite-plus/test";
import { insightCounts } from "./forkInsights.ts";

it("stores only known aggregate counters, never arbitrary renderer data", () => {
  const counts = insightCounts();
  for (const event of [
    "copy",
    "paste",
    "copy",
    "private content",
    "__proto__",
    { key: "a" },
    "https://example.test/",
    null,
  ])
    counts.record(event);
  expect(counts.flush()).toEqual({ copy: 2, paste: 1 });
  expect(counts.flush()).toBeUndefined();
});
