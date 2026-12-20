import { expect, it, vi } from "vite-plus/test";
import { scheduleOverlayReload } from "./forkUiOverlay.ts";

it("waits through a recording and applies only the latest UI after the final heartbeat", () => {
  vi.useFakeTimers();
  try {
    const applied: number[] = [];
    let current = 1;
    const reload = scheduleOverlayReload(() => applied.push(current));
    reload.changed();
    // Capture starts in the debounce window. Background heartbeats can be a minute apart.
    reload.activity();
    vi.advanceTimersByTime(60_000);
    current = 2;
    reload.changed();
    for (let minute = 0; minute < 4; minute++) {
      reload.activity();
      vi.advanceTimersByTime(60_000);
    }
    expect(applied).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(applied).toEqual([2]);
    current = 3;
    reload.changed();
    vi.advanceTimersByTime(300);
    expect(applied).toEqual([2, 3]);
  } finally {
    vi.useRealTimers();
  }
});
