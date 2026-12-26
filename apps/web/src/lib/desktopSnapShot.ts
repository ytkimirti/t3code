import type { DesktopBridge } from "@t3tools/contracts/ipc";
import type { ComposerThreadTarget } from "../composerDraftStore";
import type { ComposerAttachmentInsertion } from "@t3tools/client-runtime/composer-editor/attachment-insertion";

export const snapShotEditors = new Map<
  string,
  {
    target: ComposerThreadTarget;
    ownsShortcut: (view: Window) => boolean;
    capture: () => ComposerAttachmentInsertion | undefined;
  }
>();

// Pop-outs share the renderer, but the recording can belong to a different chat than the route.
export interface VoiceSnapShot {
  target: ComposerThreadTarget;
  settled: () => void;
}
let voiceSnapShot: ((id: string) => VoiceSnapShot) | undefined;

export function setVoiceSnapShotReader(reader: typeof voiceSnapShot) {
  voiceSnapShot = reader;
}

export function readVoiceSnapShot(id: string) {
  return voiceSnapShot?.(id);
}

export function voiceSnapShotLabel(name: string) {
  const match =
    /^Screenshot (\d+\.\d)s into Voice-(\d\d-\d\d-\d\d\.\d{3})\.(?:png|jpe?g|webp)$/.exec(name);
  if (!match) return name.replace(/^(Screenshot \d+)\.(?:png|jpe?g|webp)$/, "$1");
  const seconds = Number(match[1]);
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")} · ${match[2]!.replaceAll("-", ":")}`;
}

const SNAP_SHOT_FOCUS_EVENT = "t3code:focus-composer";

export function dispatchSnapShotComposerFocus(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SNAP_SHOT_FOCUS_EVENT));
}

export function subscribeSnapShotComposerFocus(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(SNAP_SHOT_FOCUS_EVENT, listener);
  return () => window.removeEventListener(SNAP_SHOT_FOCUS_EVENT, listener);
}

export function getDesktopSnapShotBridge(): DesktopBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge;
}
