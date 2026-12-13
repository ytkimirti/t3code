import { expect, it } from "vite-plus/test";
import { insightCounts, navigationAction } from "./forkInsights.ts";

it("stores only known aggregate counters, never arbitrary renderer data", () => {
  let enabled = true;
  const counts = insightCounts(() => enabled);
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
  enabled = false;
  counts.record("paste");
  enabled = true;
  expect(counts.flush()).toEqual({ copy: 2, paste: 1 });
  expect(counts.flush()).toBeUndefined();
});

it("classifies Electron hash history without keeping thread identifiers", () => {
  expect(navigationAction("#/settings/general", "/")).toBe("settings");
  expect(navigationAction("#/usage?tab=week", "/")).toBe("usage");
  expect(navigationAction("#/env/thread", "/")).toBe("thread");
  expect(navigationAction("#/threads/env/id", "/")).toBe("thread");
  expect(navigationAction("#/draft/id", "/")).toBe("navigation");
  expect(navigationAction("#/projects/key", "/")).toBe("navigation");
  expect(navigationAction("#/linked/via/env/id", "/")).toBe("thread");
  expect(navigationAction("", "/")).toBe("navigation");
});
