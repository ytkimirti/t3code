import { describe, expect, it } from "vite-plus/test";

import {
  forkWebAppIconCandidates,
  forkWebAppOrigin,
  isForkWebAppToggle,
  readForwardedKey,
} from "./forkWebApp";

describe("forkWebAppOrigin", () => {
  it("frames only https addresses", () => {
    expect(forkWebAppOrigin(" https://example.com/app/ ")).toBe("https://example.com");
    expect(forkWebAppOrigin("http://example.com/app/")).toBeNull();
    expect(forkWebAppOrigin("javascript:alert(1)")).toBeNull();
    expect(forkWebAppOrigin("")).toBeNull();
  });
});

describe("readForwardedKey", () => {
  const base = { key: "k", code: "KeyK", metaKey: true, ctrlKey: false };

  it("replays a Cmd or Ctrl shortcut", () => {
    expect(readForwardedKey({ ...base, shiftKey: true })).toEqual({
      key: "k",
      code: "KeyK",
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: true,
    });
    expect(readForwardedKey({ ...base, metaKey: false, ctrlKey: true })?.ctrlKey).toBe(true);
  });

  it("drops a bare modifier, which T3 would see pressed but never released", () => {
    for (const key of ["Meta", "Control", "Shift", "Alt"]) {
      expect(readForwardedKey({ ...base, key, code: `${key}Left` })).toBeNull();
    }
  });

  it("drops keys without Cmd or Ctrl and malformed messages", () => {
    expect(readForwardedKey({ ...base, metaKey: false })).toBeNull();
    expect(readForwardedKey({ ...base, key: "" })).toBeNull();
    expect(readForwardedKey({ ...base, code: 1 })).toBeNull();
  });
});

describe("isForkWebAppToggle", () => {
  const press = (
    mods: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>>,
  ) => ({
    code: "KeyY",
    metaKey: false,
    ctrlKey: false,
    shiftKey: true,
    altKey: false,
    ...mods,
  });

  it("is Cmd+Shift+Y on macOS and Ctrl+Shift+Y elsewhere", () => {
    expect(isForkWebAppToggle(press({ metaKey: true }), "MacIntel")).toBe(true);
    expect(isForkWebAppToggle(press({ ctrlKey: true }), "MacIntel")).toBe(false);
    expect(isForkWebAppToggle(press({ ctrlKey: true }), "Linux x86_64")).toBe(true);
    expect(isForkWebAppToggle(press({ metaKey: true }), "Linux x86_64")).toBe(false);
  });

  it("needs Shift and no Alt or other key", () => {
    expect(isForkWebAppToggle(press({ metaKey: true, shiftKey: false }), "MacIntel")).toBe(false);
    expect(isForkWebAppToggle(press({ metaKey: true, altKey: true }), "MacIntel")).toBe(false);
    expect(isForkWebAppToggle({ ...press({ metaKey: true }), code: "KeyU" }, "MacIntel")).toBe(
      false,
    );
  });
});

describe("forkWebAppIconCandidates", () => {
  it("tries the icon beside the page, then the origin's icons", () => {
    expect(forkWebAppIconCandidates(" https://host.ts.net/app/ ")).toEqual([
      "https://host.ts.net/app/apple-touch-icon.png",
      "https://host.ts.net/apple-touch-icon.png",
      "https://host.ts.net/favicon.ico",
    ]);
  });

  it("treats a page path without a trailing slash as its folder", () => {
    expect(forkWebAppIconCandidates("https://host.ts.net/app?x=1#y")[0]).toBe(
      "https://host.ts.net/app/apple-touch-icon.png",
    );
    expect(forkWebAppIconCandidates("https://host.ts.net/app/index.html")[0]).toBe(
      "https://host.ts.net/app/apple-touch-icon.png",
    );
  });

  it("drops duplicates for a page at the root", () => {
    expect(forkWebAppIconCandidates("https://host.ts.net")).toEqual([
      "https://host.ts.net/apple-touch-icon.png",
      "https://host.ts.net/favicon.ico",
    ]);
  });

  it("has none for an unusable URL", () => {
    expect(forkWebAppIconCandidates("http://host.ts.net/")).toEqual([]);
    expect(forkWebAppIconCandidates("")).toEqual([]);
  });
});
