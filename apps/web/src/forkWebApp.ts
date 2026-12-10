import * as Schema from "effect/Schema";
import { isMacPlatform } from "@t3tools/shared/keybindingMatching";
import { useSyncExternalStore } from "react";

import { useLocalStorage } from "./hooks/useLocalStorage";

/**
 * Fork: one web app on its own sidebar page, in an iframe kept loaded all session. postMessage:
 * T3 sends `t3-web-app:visible` (the iframe's own visibilityState stays "visible" while hidden
 * here); the page sends `t3-web-app:badge` (count) and `t3-web-app:key` (shortcuts to replay).
 */
export const FORK_WEB_APP_PATH = "/web-app";
const FORK_WEB_APP_STORAGE_KEY = "t3code:fork-web-app:v1";

export const ForkWebAppConfig = Schema.Struct({ url: Schema.String, name: Schema.String });
export type ForkWebAppConfig = typeof ForkWebAppConfig.Type;
export const FORK_WEB_APP_DEFAULT: ForkWebAppConfig = { url: "", name: "" };

export function useForkWebAppConfig() {
  return useLocalStorage(FORK_WEB_APP_STORAGE_KEY, FORK_WEB_APP_DEFAULT, ForkWebAppConfig);
}

/** The page's origin for an https URL, else null; the Mac app's secure scheme blocks http frames. */
export function forkWebAppOrigin(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Icon URLs to try for the page, best first: an apple-touch-icon beside the page and at the
 * origin (square, large), then the origin's favicon. Empty when the URL is not usable.
 */
export function forkWebAppIconCandidates(url: string): string[] {
  if (forkWebAppOrigin(url) === null) return [];
  const base = new URL(url.trim());
  base.search = "";
  base.hash = "";
  // A last segment without an extension is a folder the page serves from ("/app" is "/app/").
  if (!base.pathname.endsWith("/") && !base.pathname.split("/").at(-1)?.includes(".")) {
    base.pathname += "/";
  }
  const candidates = [
    new URL("apple-touch-icon.png", base).href,
    new URL("/apple-touch-icon.png", base).href,
    new URL("/favicon.ico", base).href,
  ];
  return [...new Set(candidates)];
}

type State = { slot: HTMLElement | null; badge: number };
let state: State = { slot: null, badge: 0 };
const listeners = new Set<() => void>();

function update(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The element the iframe covers while the page is open; null hides the iframe. */
export function setForkWebAppSlot(slot: HTMLElement | null) {
  if (state.slot !== slot) update({ slot });
}

export function setForkWebAppBadge(count: number) {
  const badge = Number.isSafeInteger(count) && count > 0 ? count : 0;
  if (state.badge !== badge) update({ badge });
}

export function useForkWebAppSlot() {
  return useSyncExternalStore(subscribe, () => state.slot);
}

export function useForkWebAppBadge() {
  return useSyncExternalStore(subscribe, () => state.badge);
}

/** A Cmd/Ctrl shortcut the page forwarded (`t3-web-app:key`), as replayable event fields. */
export function readForwardedKey(data: Record<string, unknown>): KeyboardEventInit | null {
  const { key, code, metaKey, ctrlKey, altKey, shiftKey } = data;
  if (typeof key !== "string" || typeof code !== "string" || key.length === 0) return null;
  // A bare modifier would stay held in T3's modifier state: its release is never forwarded.
  if (/^(Meta|Control|Shift|Alt|AltGraph|OS)$/.test(key)) return null;
  if (metaKey !== true && ctrlKey !== true) return null;
  return {
    key,
    code,
    metaKey: metaKey === true,
    ctrlKey: ctrlKey === true,
    altKey: altKey === true,
    shiftKey: shiftKey === true,
  };
}

/** Opens the web app page, or leaves it: Cmd+Shift+Y (Ctrl+Shift+Y off macOS); also forwarded from the page. */
export function isForkWebAppToggle(
  event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  platform: string,
): boolean {
  const mac = isMacPlatform(platform);
  return (
    event.code === "KeyY" &&
    event.shiftKey &&
    !event.altKey &&
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  );
}

export function forkWebAppToggleLabel(platform: string): string {
  return isMacPlatform(platform) ? "⌘⇧Y" : "Ctrl+Shift+Y";
}
