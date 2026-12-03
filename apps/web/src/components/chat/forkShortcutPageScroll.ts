import type { PageScrollKey, PageScrollStep } from "./pageScrollController";

interface PageScrollControls {
  readonly keyDown: (key: PageScrollKey, step: PageScrollStep) => void;
  readonly release: () => void;
}

let active: {
  readonly controls: PageScrollControls;
  readonly release: () => void;
  code: string;
} | null = null;

/**
 * Like a mouse wheel rather than PageUp: a tap moves about two lines of text, a hold
 * glides at 0.6 px/ms (600 px/s), speeding up to 1.8 px/ms over 1.5 s.
 */
export const SHORTCUT_SCROLL_STEP: PageScrollStep = {
  distancePx: 80,
  holdPxPerMs: 0.6,
  holdMaxPxPerMs: 1.8,
  holdAccelerationMs: 1500,
};

// macOS can omit a letter's keyup while Command is held, so any modifier keyup ends a hold.
const MODIFIER_KEYS = new Set(["Control", "Shift", "Meta", "Alt"]);

/**
 * Fork: chat.scrollUp/Down drive the timeline scroll in wheel-sized steps while held. The
 * chord's keyup carries a letter, not PageUp, so its keyup, a modifier's, or blur ends the
 * hold; a hold that moves to another (remounted) chat releases the old one first.
 */
export function pageScrollFromShortcut(
  event: KeyboardEvent,
  key: PageScrollKey,
  controls: PageScrollControls,
): boolean {
  if (event.isComposing) return false;
  // Callers pass a fresh object per key; a chat's stable release callback identifies it.
  if (active !== null && active.controls.release !== controls.release) active.release();
  controls.keyDown(key, SHORTCUT_SCROLL_STEP);
  if (active !== null) {
    active.code = event.code;
    return true;
  }
  const onKeyUp = (keyup: KeyboardEvent) => {
    if (keyup.code === active?.code || MODIFIER_KEYS.has(keyup.key)) release();
  };
  const release = () => {
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", release);
    if (active?.release === release) active = null;
    controls.release();
  };
  active = { controls, release, code: event.code };
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", release);
  return true;
}
