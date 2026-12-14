import { expect, it, vi } from "vite-plus/test";
import type { App, IpcMain, WebContents } from "electron";
import { trackForkActivity } from "./forkActivity.ts";

it("ignores focus and scrolling and keeps input separate from capture heartbeats", () => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const emitter = {
    on: (key: string, handler: (...args: unknown[]) => void) => listeners.set(key, handler),
  };
  let now = 1500;
  const write = vi.fn();
  trackForkActivity(emitter as unknown as App, emitter as unknown as IpcMain, () => now, write);
  const contents = { ...emitter, isFocused: () => false } as unknown as WebContents;
  listeners.get("web-contents-created")!({}, contents);
  now = 120_900;
  listeners.get("browser-window-focus")?.();
  listeners.get("input-event")!({}, { type: "mouseMove" });
  listeners.get("input-event")!({}, { type: "mouseWheel" });
  expect(write.mock.calls).toEqual([[2, 0]]);
  listeners.get("before-input-event")!({}, { key: "s" });
  listeners.get("before-input-event")!({}, { key: "s" });
  listeners.get("fork:activity")!();
  now += 1_000;
  listeners.get("input-event")!({}, { type: "mouseDown" });
  expect(write.mock.calls).toEqual([
    [2, 0],
    [2, 121],
    [121, 121],
    [121, 122],
  ]);
});

it("waits through native file selection and releases on dismissal or window close", () => {
  vi.useFakeTimers();
  try {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const on = (key: string, handler: (...args: unknown[]) => void) => listeners.set(key, handler);
    const emitter = { on, once: on };
    const write = vi.fn();
    trackForkActivity(emitter as unknown as App, emitter as unknown as IpcMain, Date.now, write);
    listeners.get("browser-window-created")!({}, emitter);
    for (const event of ["sheet-end", "closed"]) {
      vi.setSystemTime(0);
      listeners.get("sheet-begin")!();
      write.mockClear();
      vi.advanceTimersByTime(180_000);
      expect(write).toHaveBeenLastCalledWith(181, 0);
      listeners.get(event)!();
      write.mockClear();
      vi.advanceTimersByTime(180_000);
      expect(write).not.toHaveBeenCalled();
    }
  } finally {
    vi.useRealTimers();
  }
});
