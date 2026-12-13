import { expect, it, vi } from "vite-plus/test";
import type { App, IpcMain, WebContents } from "electron";
import { trackForkActivity } from "./forkActivity.ts";

it("timestamps T3 input, including unfocused scrolling and voice, without logging input data", () => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const emitter = {
    on: (key: string, handler: (...args: unknown[]) => void) => listeners.set(key, handler),
  };
  let now = 1500;
  const write = vi.fn();
  trackForkActivity(emitter as unknown as App, emitter as unknown as IpcMain, () => now, write);
  const contents = { ...emitter, isFocused: () => false } as unknown as WebContents;
  listeners.get("web-contents-created")!({}, contents);
  listeners.get("browser-window-focus")!();
  now = 120_900;
  listeners.get("input-event")!({}, { type: "mouseMove" });
  expect(write.mock.calls).toEqual([[2]]);
  listeners.get("input-event")!({}, { type: "mouseWheel" });
  now = 240_990;
  listeners.get("before-input-event")!({}, { key: "s" });
  now += 1_000;
  listeners.get("fork:activity")!();
  expect(write.mock.calls).toEqual([[2], [121], [241], [242]]);
});
