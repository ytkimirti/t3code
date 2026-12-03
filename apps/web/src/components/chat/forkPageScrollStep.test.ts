import { describe, expect, it } from "vite-plus/test";

import { SHORTCUT_SCROLL_STEP as step } from "./forkShortcutPageScroll";
import { createPageScrollController } from "./pageScrollController";

function setup() {
  let time = 0;
  let frames = new Map<number, FrameRequestCallback>();
  const timers = new Map<number, { at: number; run: () => void }>();
  let nextId = 1;
  let top = 50_000;
  // Chromium keeps scrollTop in whole pixels.
  const container = {
    clientHeight: 800,
    scrollHeight: 100_000,
    get scrollTop() {
      return top;
    },
    set scrollTop(value: number) {
      top = Math.round(value);
    },
    getBoundingClientRect: () => ({ height: 800 }),
  };
  const controller = createPageScrollController({
    getContainer: () => container,
    getScrollPaddingBottomPx: () => 0,
    env: {
      now: () => time,
      requestAnimationFrame: (callback) => {
        frames.set(nextId, callback);
        return nextId++;
      },
      cancelAnimationFrame: (handle) => void frames.delete(handle),
      setTimeout: (run, delay) => {
        timers.set(nextId, { at: time + delay, run });
        return nextId++;
      },
      clearTimeout: (handle) => void timers.delete(handle),
      prefersReducedMotion: () => false,
    },
  });
  // Advances time in 16 ms frames, firing due timers and animation frames.
  const advance = (ms: number, frameMs = 16) => {
    const end = time + ms;
    while (time < end) {
      time = Math.min(end, time + frameMs);
      for (const [id, timer] of timers) {
        if (timer.at <= time) {
          timers.delete(id);
          timer.run();
        }
      }
      const due = frames;
      frames = new Map();
      for (const callback of due.values()) callback(time);
    }
  };
  return { container, controller, advance };
}

describe("wheel-sized shortcut scroll", () => {
  it("moves one step per tap, not a page", () => {
    const { container, controller, advance } = setup();
    controller.handleKeyDown("PageDown", step);
    advance(50);
    controller.handleKeyUp("PageDown");
    advance(300);
    expect(container.scrollTop).toBe(50_000 + step.distancePx);
  });

  it("adds up quick taps the same way", () => {
    const { container, controller, advance } = setup();
    controller.handleKeyDown("PageUp", step);
    advance(32);
    controller.handleKeyUp("PageUp");
    controller.handleKeyDown("PageUp", step);
    advance(32);
    controller.handleKeyUp("PageUp");
    advance(300);
    expect(container.scrollTop).toBe(50_000 - 2 * step.distancePx);
  });

  it("glides slowly while held", () => {
    const { container, controller, advance } = setup();
    controller.handleKeyDown("PageDown", step);
    advance(1150);
    controller.handleKeyUp("PageDown");
    const moved = container.scrollTop - 50_000;
    // One step, then about a second at 0.6 to 1.4 px/ms.
    expect(moved).toBeGreaterThan(600);
    expect(moved).toBeLessThan(1400);
  });

  it("keeps gliding through frames too short to move a whole pixel", () => {
    const { container, controller, advance } = setup();
    controller.handleKeyDown("PageDown", step);
    advance(200);
    const before = container.scrollTop;
    advance(100, 0.5);
    controller.handleKeyUp("PageDown");
    expect(container.scrollTop - before).toBeGreaterThan(50);
  });

  it("keeps a wheel scroll made during a tap", () => {
    const { container, controller, advance } = setup();
    controller.handleKeyDown("PageDown", step);
    advance(32);
    controller.handleKeyUp("PageDown");
    container.scrollTop -= 500;
    advance(300);
    expect(container.scrollTop).toBe(50_000 + step.distancePx - 500);
  });

  it("keeps a wheel scroll made between two quick taps", () => {
    const { container, controller, advance } = setup();
    controller.handleKeyDown("PageDown", step);
    advance(32);
    controller.handleKeyUp("PageDown");
    container.scrollTop -= 500;
    controller.handleKeyDown("PageDown", step);
    advance(32);
    controller.handleKeyUp("PageDown");
    advance(300);
    expect(container.scrollTop).toBe(50_000 + 2 * step.distancePx - 500);
  });

  it("keeps a wheel or list scroll made during a glide", () => {
    const { container, controller, advance } = setup();
    controller.handleKeyDown("PageDown", step);
    advance(300);
    container.scrollTop -= 500;
    const flicked = container.scrollTop;
    advance(32);
    controller.handleKeyUp("PageDown");
    expect(container.scrollTop).toBeGreaterThan(flicked);
    expect(container.scrollTop).toBeLessThan(flicked + 50);
  });

  it("keeps a page per press without a step", () => {
    const { container, controller, advance } = setup();
    controller.handleKeyDown("PageDown");
    advance(50);
    controller.handleKeyUp("PageDown");
    advance(300);
    expect(container.scrollTop).toBeGreaterThan(50_700);
  });
});
