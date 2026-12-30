import { useEffect, useEffectEvent, type RefObject } from "react";

type Framed = { readonly contentWindow: Pick<Window, "postMessage"> | null };

/**
 * Fork: the framed app may hold spoken conversations of its own. Only one at a time: whichever
 * starts ends the other, so they never hear each other.
 */
export function ForkWebAppTalk({
  frameRef,
  origin,
  talking,
  onFramedTalk,
}: {
  frameRef: RefObject<Framed | null>;
  origin: string | null;
  talking: boolean;
  onFramedTalk: () => void;
}) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the framed page (another window) that Talk holds the microphone
  useEffect(() => {
    if (!talking || !origin) return;
    frameRef.current?.contentWindow?.postMessage({ type: "t3-web-app:talk", on: true }, origin);
  }, [frameRef, origin, talking]);

  const framedTalk = useEffectEvent(onFramedTalk);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window message listener for the framed page's own conversation
  useEffect(() => {
    if (!origin) return;
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (event.origin !== origin || !frame || event.source !== frame.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (data?.type === "t3-web-app:talk" && data.on === true) framedTalk();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frameRef, origin]);

  return null;
}
