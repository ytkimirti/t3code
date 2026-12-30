import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import {
  FORK_WEB_APP_PATH,
  connectWebCapture,
  forkWebAppOrigin,
  isForkWebAppToggle,
  readForwardedKey,
  setForkWebAppBadge,
  useForkWebAppSlot,
  useForkWebAppConfig,
} from "../../forkWebApp";
import { stopTalk, useTalk } from "../../forkTalk/talkSession";
import { observeResize } from "~/lib/observeResize";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { ForkWebAppTalk } from "./ForkWebAppTalk";

/** `slot`: the element measured, so a box left from an earlier visit is never shown. */
type Rect = { slot: HTMLElement; left: number; top: number; width: number; height: number };

/**
 * Fork: the configured web app, loaded once in the app shell and kept for the session. It sits
 * fixed over the page's slot while /web-app is open and stays loaded, invisible, everywhere
 * else; moving an iframe in the DOM would reload it.
 */
export function ForkWebAppFrame() {
  const [config] = useForkWebAppConfig();
  const origin = forkWebAppOrigin(config.url);
  const src = origin ? config.url.trim() : null;
  const slot = useForkWebAppSlot();
  const talk = useTalk();
  const gt = useGT();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const shown = slot !== null && rect?.slot === slot;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the slot element's box (DOM measurement) while the page is open
  useLayoutEffect(() => {
    if (!slot) return;
    const measure = () => {
      const box = slot.getBoundingClientRect();
      setRect((previous) =>
        previous?.slot === slot &&
        previous.left === box.left &&
        previous.top === box.top &&
        previous.width === box.width &&
        previous.height === box.height
          ? previous
          : { slot, left: box.left, top: box.top, width: box.width, height: box.height },
      );
    };
    measure();
    const stopObserving = observeResize(slot, measure);
    window.addEventListener("resize", measure);
    return () => {
      stopObserving();
      window.removeEventListener("resize", measure);
    };
  }, [slot]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the framed page (another window) whether it is on screen, now and after each load
  useEffect(() => {
    // `src` re-keys the iframe: listen on the new one, which loads without this state.
    const frame = frameRef.current;
    if (!frame || !origin || !src) return;
    const post = () =>
      frame.contentWindow?.postMessage({ type: "t3-web-app:visible", visible: shown }, origin);
    post();
    // Typing goes to the page once it shows, unless something else on screen has focus.
    if (shown && (document.activeElement === null || document.activeElement === document.body)) {
      frame.focus();
    }
    frame.addEventListener("load", post);
    return () => frame.removeEventListener("load", post);
  }, [origin, shown, src]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one private channel per loaded iframe document
  useEffect(() => {
    const frame = frameRef.current;
    if (!origin || !src || !frame) return;
    let close = connectWebCapture(frame, origin);
    const loaded = () => {
      close();
      close = connectWebCapture(frame, origin);
    };
    frame.addEventListener("load", loaded);
    return () => {
      frame.removeEventListener("load", loaded);
      close();
    };
  }, [origin, src]);
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const onPage = useLocation({ select: (location) => location.pathname === FORK_WEB_APP_PATH });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the page's toggle shortcut
  useEffect(() => {
    if (!origin) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isForkWebAppToggle(event, navigator.platform)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (onPage) void navigateToMainApp();
      else void navigate({ to: FORK_WEB_APP_PATH });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, navigateToMainApp, onPage, origin]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window message listener for the framed page's unread count and shortcuts
  useEffect(() => {
    if (!origin) return;
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (event.origin !== origin || !frame || event.source !== frame.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (data?.type === "t3-web-app:badge" && typeof data.count === "number") {
        setForkWebAppBadge(data.count);
      } else if (data?.type === "t3-web-app:key" && document.activeElement === frame) {
        // Keys pressed inside the page never reach T3's window: replay its shortcuts here, as
        // BrowserDocumentFrame does for HTML previews. The page is the one the user configured.
        const key = readForwardedKey(data);
        if (key)
          frame.dispatchEvent(
            new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true }),
          );
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      setForkWebAppBadge(0);
    };
  }, [origin]);

  if (!src) return null;
  // Below the sidebar (z-10) so its rail and toggle stay on top.
  const style: CSSProperties =
    shown && rect
      ? {
          position: "fixed",
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          zIndex: 1,
        }
      : {
          position: "fixed",
          left: 0,
          top: 0,
          // The last size, so a hidden page keeps its layout (a narrower one switches modes).
          width: rect?.width ?? 1024,
          height: rect?.height ?? 768,
          visibility: "hidden",
          pointerEvents: "none",
          zIndex: -1,
        };
  return (
    <>
      <ForkWebAppTalk
        frameRef={frameRef}
        onFramedTalk={stopTalk}
        origin={origin}
        talking={talk.status !== "off"}
      />
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- the configured app needs its own origin, scripts, storage and sockets */}
      <iframe
        aria-hidden={!shown}
        allow="geolocation; microphone; camera; clipboard-read; clipboard-write; fullscreen; autoplay"
        className="border-0 bg-background"
        key={src}
        ref={frameRef}
        src={src}
        style={style}
        tabIndex={shown ? 0 : -1}
        title={config.name.trim() || gt`Web app`}
      />
    </>
  );
}
