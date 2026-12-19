import { isSome } from "effect/Option";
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
 * Icon URLs to try for the page, best first: the apple-touch-icon (square, large), then the
 * favicon, both in the page's folder only, since a host can serve other apps at its root.
 * Empty when the URL is not usable.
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
  return [new URL("apple-touch-icon.png", base).href, new URL("favicon.ico", base).href];
}

type State = {
  slot: HTMLElement | null;
  badge: number;
  chats: (ChatList & { port: MessagePort; frame: HTMLIFrameElement }) | null;
};
let state: State = { slot: null, badge: 0, chats: null };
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

/** Opens the web app page, or leaves it: Ctrl+Shift+Y (also Cmd+Shift+Y on macOS); also forwarded from the page. */
export function isForkWebAppToggle(
  event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  platform: string,
): boolean {
  const mac = isMacPlatform(platform);
  return (
    event.code === "KeyY" &&
    event.shiftKey &&
    !event.altKey &&
    ((event.ctrlKey && !event.metaKey) || (mac && event.metaKey && !event.ctrlKey))
  );
}

export function forkWebAppToggleLabel(platform: string): string {
  return isMacPlatform(platform) ? "⌃⇧Y" : "Ctrl+Shift+Y";
}

// The configured app may offer its own chat list. Keep it in memory only, scoped to
// the current iframe document. A navigation closes the old message port.
const ChatList = Schema.Struct({
  current: Schema.String,
  chats: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      unread: Schema.Boolean,
      busy: Schema.Boolean,
    }),
  ),
});
type ChatList = typeof ChatList.Type;
const parseChatList = Schema.decodeUnknownOption(ChatList);
export function useWebChats() {
  return useSyncExternalStore(subscribe, () => state.chats);
}
export function connectWebChats(frame: HTMLIFrameElement, origin: string) {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => {
    const parsed = parseChatList(data);
    if (!isSome(parsed)) return;
    const { current, chats } = parsed.value;
    if (!chats.some((c) => c.id === current)) return;
    update({ chats: { current, chats, port: port1, frame } });
  };
  frame.contentWindow?.postMessage({ type: "t3-web-app:connect" }, origin, [port2]);
  return () => {
    port1.close();
    if (state.chats?.port === port1) update({ chats: null });
  };
}

/** Pin screenshots at picker start, including the originating chat and document. */
export function activeWebChatCapture() {
  const target = state.chats;
  if (!state.slot || !target || target.frame.getAttribute("aria-hidden") === "true") return null;
  return (captureId: string, dataUrl: string) =>
    new Promise<boolean>((resolve) => {
      if (state.chats?.port !== target.port) return resolve(false);
      const { port1, port2 } = new MessageChannel();
      const done = (ok: boolean) => {
        clearTimeout(timer);
        port1.close();
        resolve(ok);
      };
      const timer = window.setTimeout(() => done(false), 15000);
      port1.onmessage = (event) => done(event.data === true);
      target.port.postMessage({ type: "capture", id: target.current, captureId, dataUrl }, [port2]);
    });
}
