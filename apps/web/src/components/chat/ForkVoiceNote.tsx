import { type MarkedText, resolveMarkedText } from "@t3tools/client-runtime/errors";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, LockKeyholeIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import {
  composerTargetKey,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { holdDesktopActivity } from "../../lib/holdDesktopActivity";
import { setVoiceSnapShotReader } from "../../lib/desktopSnapShot";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadPopoutStore } from "../../threadPopoutStore";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import { createBrowserPcmCapture } from "../../speech/browserPcmCapture";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { resolveSpeechPresentation } from "./ComposerSpeechButton";
import { pendingDraftWork } from "./pendingDraftWork";
import { VoiceInputPill, VoiceWaveform } from "./VoiceInputPill";

const limit = 300;
// Pop-outs share the main renderer. Only the recording owner may consume a global stop.
let recording: Note | null = null;

// A window showing a pop-out placeholder has no composer to handle the stop tap.
function stopLockedNote(event: KeyboardEvent) {
  if (event.key !== "F17" || event.repeat || !recording?.locked) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  recording.finish();
  return true;
}

function listenForStop(signal: AbortSignal) {
  const listen = () => {
    const options = { capture: true, signal };
    window.addEventListener("keydown", stopLockedNote, options);
    for (const popout of useThreadPopoutStore.getState().popouts) {
      popout.window.addEventListener("keydown", stopLockedNote, options);
    }
  };
  listen();
  const unsubscribe = useThreadPopoutStore.subscribe((state, previous) => {
    if (state.popouts !== previous.popouts) listen();
  });
  signal.addEventListener("abort", unsubscribe, { once: true });
}

function voiceFile(samples: Float32Array, clip: string, offsets: number[]) {
  // The capture worklet delivers mono 16 kHz floats. Write a lossless PCM16 WAV.
  const dataEnd = 44 + samples.length * 2;
  const buffer = new ArrayBuffer(dataEnd + (offsets.length ? 12 + offsets.length * 24 : 0));
  const view = new DataView(buffer);
  const tag = (at: number, value: string) =>
    new Uint8Array(buffer, at, 4).set(new TextEncoder().encode(value));
  tag(0, "RIFF");
  view.setUint32(4, buffer.byteLength - 8, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, dataEnd - 44, true);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]!));
    view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  // RIFF cue points follow the audio, so readers that only understand PCM can ignore them.
  if (offsets.length) {
    tag(dataEnd, "cue ");
    view.setUint32(dataEnd + 4, 4 + offsets.length * 24, true);
    view.setUint32(dataEnd + 8, offsets.length, true);
    offsets.forEach((seconds, index) => {
      const at = dataEnd + 12 + index * 24;
      const sample = Math.min(samples.length - 1, Math.round(seconds * 16_000));
      view.setUint32(at, index + 1, true);
      view.setUint32(at + 4, sample, true);
      tag(at + 8, "data");
      view.setUint32(at + 20, sample, true);
    });
  }
  const duration = Math.ceil(samples.length / 16_000);
  return new File([buffer], `Voice-${duration}s-${clip}.wav`, { type: "audio/wav" });
}

// A draft without an upload id would reload as an unrecoverable “attach again” chip.
// Track the File across draft moves even if the recording composer unmounts.
function protectPendingVoiceNote(file: File) {
  if (!window.desktopBridge) return;
  const pending = () =>
    Object.values(useComposerDraftStore.getState().draftsByThreadKey).some((draft) =>
      draft.files.some((entry) => entry.file === file && !entry.uploadedAttachmentId),
    );
  if (!pending()) return;
  const upload = new AbortController();
  holdDesktopActivity(upload.signal);
  const unsubscribe = useComposerDraftStore.subscribe((state, previous) => {
    if (state.draftsByThreadKey === previous.draftsByThreadKey || pending()) return;
    unsubscribe();
    upload.abort();
  });
}

type Note = {
  locked: boolean;
  startedAt: number | null;
  saving?: boolean;
  finish: () => void;
  sendNext: () => void;
  cancel: () => void;
};

const formatElapsed = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function RecordingPill({ note, level }: { note: Note; level: number }) {
  const gt = useGT();
  const resolve = useMessages();
  const { startedAt, saving } = note;
  const [elapsed, setElapsed] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the timer displaying the recording duration
  useEffect(() => {
    if (startedAt === null || saving) return;
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAt) / 1_000)),
      250,
    );
    return () => window.clearInterval(timer);
  }, [startedAt, saving]);
  const starting = startedAt === null;
  const { status } = resolveSpeechPresentation(
    {
      phase: saving ? "post-processing" : starting ? "preparing" : "recording",
      error: null,
      errorAction: null,
    },
    null,
    resolve,
  );
  return (
    <VoiceInputPill>
      <Button
        type="button"
        size="icon-sm-pill"
        variant="ghost"
        data-fork-action="voice"
        aria-label={gt`Discard recording`}
        title={`${gt`Discard recording`} (Esc)`}
        onPointerDown={(event) => event.preventDefault()}
        onClick={note.cancel}
      >
        <XIcon />
      </Button>
      <div
        className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
        role="status"
        aria-live={starting || saving ? "polite" : "off"}
        aria-label={status ?? undefined}
      >
        {note.locked && (
          <LockKeyholeIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        )}
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatElapsed(elapsed)} / {formatElapsed(limit)}
        </span>
        <div className="me-1.5 flex w-16 min-w-0 shrink grow">
          {saving ? <Spinner aria-hidden /> : <VoiceWaveform level={starting ? 0 : level} />}
        </div>
      </div>
      {!saving && (
        <Button
          type="button"
          size="icon-sm-pill"
          data-fork-action="voice"
          aria-label={gt`Stop voice input`}
          title={`${gt`Stop voice input`} (⌘)`}
          disabled={starting}
          onPointerDown={(event) => event.preventDefault()}
          onClick={note.finish}
        >
          {starting ? <Spinner aria-hidden /> : <CheckIcon />}
        </Button>
      )}
    </VoiceInputPill>
  );
}

export function ForkVoiceNote({
  draftTarget,
  onAttach,
  onSendNext,
  ownsShortcut,
  enabled,
}: {
  draftTarget: ComposerThreadTarget;
  enabled: boolean;
  ownsShortcut: () => boolean;
  onSendNext: (file: File, target: ComposerThreadTarget) => void;
  onAttach: (file: File, target: ComposerThreadTarget) => Promise<void>;
}) {
  const view = useOwnerWindow();
  const draftKey = composerTargetKey(draftTarget);
  const readTarget = useStableCallback(() => draftTarget);
  const canStart = useStableCallback(() => {
    if (!enabled || !ownsShortcut()) return false;
    const modal = view.document.querySelector('[aria-modal="true"]');
    const comment = view.document.activeElement?.closest("[data-citation-comment-editor]");
    return !modal || (comment != null && modal.contains(comment));
  });
  const sendNext = useStableCallback(onSendNext);
  const attach = useStableCallback(onAttach);
  const resolve = useMessages();
  const translate = useStableCallback((text: MarkedText) => resolveMarkedText(text, resolve));
  const [note, setNote] = useState<Note | null>(null);
  const [level, setLevel] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the window shortcut and microphone for exactly one draft
  useLayoutEffect(() => {
    let current: Note | null = null;
    let lastTap = -Infinity;
    let interruptTimer: number | undefined;
    const selecting = new Set<string>();
    const clearInterrupt = () => {
      window.clearTimeout(interruptTimer);
      interruptTimer = undefined;
    };
    // The modifier event can arrive just before the desktop capture request.
    const interruptHold = () => {
      if (
        !current ||
        current.locked ||
        current.saving ||
        selecting.size ||
        interruptTimer !== undefined
      )
        return;
      interruptTimer = window.setTimeout(() => current?.cancel(), 350);
    };
    let mounted = true;
    const start = (locked: boolean) => {
      // Save through the citation editor before attachment insertion moves focus into the prompt.
      const comment = view.document.activeElement?.closest("[data-citation-comment-editor]");
      if (comment) {
        const save = comment.querySelector<HTMLButtonElement>("[data-citation-save]");
        if (!save || save.disabled || comment.querySelector("textarea[readonly]")) return;
        save.click();
      }
      let submit = false;
      const target = readTarget();
      const clip = new Date().toISOString().slice(11, 23).replaceAll(":", "-");
      const abort = new AbortController();
      const { signal } = abort;
      let limitTimer: number | undefined;
      const captures = new Map<string, { offset: number; ready: Promise<void> }>();
      const cancel = () => {
        if (signal.aborted) return;
        abort.abort();
        window.clearTimeout(limitTimer);
        capture.cancelRecording();
        if (recorder.uri) capture.deleteRecording(recorder.uri);
        clearInterrupt();
        selecting.clear();
        if (recording?.cancel === cancel) {
          setVoiceSnapShotReader(undefined);
          recording = null;
        }
        current = null;
        lastTap = -Infinity;
        pendingDraftWork.end(draftKey);
        setNote((note) => (note?.cancel === cancel ? null : note));
      };
      const fail = (text: MarkedText) => {
        if (signal.aborted) return;
        cancel();
        toastManager.add({ type: "error", title: translate(text) });
      };
      const save = async () => {
        await recorder.stop();
        if (signal.aborted) return;
        const uri = recorder.uri;
        const samples = uri
          ? new Float32Array(await (await fetch(uri, { signal })).arrayBuffer())
          : null;
        if (signal.aborted) return;
        if (
          !samples ||
          samples.length < 1600 ||
          !samples.some((sample) => Math.abs(sample) > 0.0001)
        ) {
          fail([msg("No audio was recorded. Try again.")]);
          return;
        }
        // The coordinator settles on delivery, cancellation, bridge teardown or its watchdog.
        await Promise.all(Array.from(captures.values(), (shot) => shot.ready));
        if (signal.aborted) return;
        const images = useComposerDraftStore.getState().getComposerDraft(target)?.images ?? [];
        const names = new Map<string, string>();
        const offsets: number[] = [];
        for (const entry of captures) {
          const [id, { offset }] = entry;
          const image = images.find((entry) => entry.id === id);
          if (!image) continue;
          const ext = image.name.split(".").at(-1);
          names.set(id, `Screenshot ${offset.toFixed(1)}s into Voice-${clip}.${ext}`);
          offsets.push(offset);
        }
        const file = voiceFile(samples, clip, offsets);
        await attach(file, target);
        protectPendingVoiceNote(file);
        if (signal.aborted) return;
        // A cancelled or rejected note leaves ordinary screenshots, never dangling timestamps.
        useComposerDraftStore.getState().renameImages(target, names);
        cancel();
        if (submit && mounted && canStart()) sendNext(file, target);
      };
      const finish = () => {
        if (current?.saving || signal.aborted) return;
        if (interruptTimer !== undefined) {
          cancel();
          return;
        }
        if (current?.startedAt == null) {
          fail([msg("No audio was recorded. Try again.")]);
          return;
        }
        window.clearTimeout(limitTimer);
        current = { ...current, saving: true };
        recording = null;
        setNote(current);
        setVoiceSnapShotReader(undefined);
        void save().catch(() => fail([msg("Unable to add to chat")]));
      };
      const capture = createBrowserPcmCapture({
        getMicrophoneId: chooseRecordingMicrophone,
        onLevel: setLevel,
        onError: (failure) => fail(failure.i18nMessage ?? [failure.message]),
      });
      const { recorder } = capture;
      pendingDraftWork.begin(draftKey);
      const finishAndSend = () => {
        submit = true;
        finish();
      };
      current = { locked, startedAt: null, cancel, finish, sendNext: finishAndSend };
      recording = current;
      if (locked) listenForStop(signal);
      setNote(current);
      void recorder
        .prepareToRecordAsync(signal)
        .then(() => {
          if (signal.aborted) return;
          recorder.record();
          setVoiceSnapShotReader((id) => {
            clearInterrupt();
            selecting.add(id);
            const { promise, resolve } = Promise.withResolvers<void>();
            captures.set(id, { offset: capture.recordedSamples() / 16_000, ready: promise });
            return {
              target,
              settled: () => {
                selecting.delete(id);
                resolve();
              },
            };
          });
          limitTimer = window.setTimeout(finish, limit * 1_000);
          current = { locked, startedAt: Date.now(), cancel, finish, sendNext: finishAndSend };
          setNote(current);
        })
        .catch(() =>
          fail([
            msg(
              "Microphone access is required for voice input. Allow access in your browser or system settings and try again.",
            ),
          ]),
        );
    };
    const down = (event: KeyboardEvent) => {
      // Karabiner holds Command with F18. Slash is the same physical key on Turkish Q.
      if (
        current &&
        event.metaKey &&
        (event.code === "Slash" || event.key === "Enter") &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat && current.startedAt !== null) {
          clearInterrupt();
          current.sendNext();
        }
        return;
      }
      if (current && event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        current.cancel();
        return;
      }
      // Karabiner emits only isolated right-Command taps or holds, not normal chords.
      if (event.key === "F17" || event.key === "F18") {
        if (stopLockedNote(event)) return;
        if (!current && (recording !== null || !canStart())) {
          lastTap = -Infinity;
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.repeat) return;
        const tap = event.key === "F17";
        if (current) return;
        const now = performance.now();
        if (tap && now - lastTap > 350) {
          lastTap = now;
          return;
        }
        lastTap = -Infinity;
        start(tap);
      } else {
        lastTap = -Infinity;
        if (event.metaKey) interruptHold();
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.key !== "F18" || !current || current.locked) return;
      current.finish();
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const blur = () => {
      lastTap = -Infinity;
      if (current && !current.locked) current.finish();
    };
    let backgroundHold = false;
    const background = (event: Event) => {
      const action: unknown = (event as CustomEvent<unknown>).detail;
      if (action === "reset") lastTap = -Infinity;
      if (action === "interrupt" && backgroundHold) interruptHold();
      if (action === "release" || action === "cancel") {
        if (backgroundHold && current && !current.locked && !current.saving) {
          if (action === "cancel") current.cancel();
          else current.finish();
        }
        backgroundHold = false;
      } else if (action === "tap" || action === "hold") {
        if (!current) {
          const { popouts, workingKey } = useThreadPopoutStore.getState();
          const target = popouts.find((entry) => entry.key === workingKey)?.window ?? window;
          if (recording || target !== view) {
            lastTap = -Infinity;
            return;
          }
        }
        const wasIdle = !current;
        down(new KeyboardEvent("keydown", { key: action === "tap" ? "F17" : "F18" }));
        if (action === "hold" && wasIdle) backgroundHold = !!current;
      }
    };
    window.addEventListener("fork:voice", background);
    view.addEventListener("keydown", down, true);
    view.addEventListener("keyup", up, true);
    view.addEventListener("blur", blur);
    return () => {
      mounted = false;
      window.removeEventListener("fork:voice", background);
      view.removeEventListener("keydown", down, true);
      view.removeEventListener("keyup", up, true);
      view.removeEventListener("blur", blur);
      // A completed recording belongs to this draft even after navigation.
      if (current?.saving) setNote(null);
      else current?.cancel();
    };
  }, [draftKey, readTarget, attach, sendNext, canStart, translate, view]);

  if (!note) return null;
  return (
    <div className="flex justify-center py-1">
      <RecordingPill key={note.startedAt} note={note} level={level} />
    </div>
  );
}
