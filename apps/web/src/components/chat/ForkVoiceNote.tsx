import { encodeSpeechWav } from "@t3tools/shared/speech";
import { type MarkedText, resolveMarkedText } from "@t3tools/client-runtime/errors";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, LockKeyholeIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import {
  composerTargetKey,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { holdDesktopActivity } from "../../lib/holdDesktopActivity";
import { setVoiceSnapShotReader } from "../../lib/desktopSnapShot";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadPopoutStore } from "../../threadPopoutStore";
import { isElementOfAnyWindow, useOwnerWindow } from "../../lib/ownerWindow";
import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import { createBrowserPcmCapture } from "../../speech/browserPcmCapture";
import type { LocalSpeech } from "../../speech/forkTranscribe";
import { forkVoiceOwners } from "../../speech/forkVoiceKey";
import { type ForkVoiceStatus, setForkVoiceStatuses } from "../../speech/forkVoiceStatus";
import { recordingFile } from "../files/voiceWaveform";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { resolveSpeechPresentation } from "./ComposerSpeechButton";
import { VoiceInputPill, VoiceWaveform } from "./VoiceInputPill";

const limit = 300;
// Pop-outs share the main renderer. Only the recording owner may consume a global stop.
let recording: ActiveNote | null = null;
// The next thread is already open while the Enter that sent the note is still held.
let enterHeld = false;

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

/** Returns false when the text stayed in the draft. */
type Send = (prompt: string) => boolean;

type Note = {
  locked: boolean;
  startedAt: number | null;
  finish: () => void;
  cancel: () => void;
};

/** `statusKey` is the thread the note goes to, or null when its text goes to another field. */
type ActiveNote = Note & { statusKey: string | null };

// Transcription outlives the composer: Command Enter opens the next thread while it runs.
type Transcribing = {
  draftKey: string;
  statusKey: string | null;
  send: Send | null;
  cancel: () => void;
};
let transcribing: readonly Transcribing[] = [];
const transcribingListeners = new Set<() => void>();

function publishStatuses() {
  const next = new Map<string, ForkVoiceStatus>();
  for (const { statusKey } of transcribing) if (statusKey) next.set(statusKey, "transcribing");
  if (recording?.statusKey) next.set(recording.statusKey, "dictating");
  setForkVoiceStatuses(next);
}

function setRecording(next: ActiveNote | null) {
  recording = next;
  publishStatuses();
}

function setTranscribing(next: readonly Transcribing[]) {
  transcribing = next;
  publishStatuses();
  for (const listener of transcribingListeners) listener();
}

function subscribeTranscribing(listener: () => void) {
  transcribingListeners.add(listener);
  return () => transcribingListeners.delete(listener);
}

const COMPOSER = '[data-testid="composer-editor"]';
const FIELD =
  'textarea:not([readonly]), [contenteditable="true"], input:not([readonly], [type="checkbox"], [type="radio"], [type="range"], [type="button"])';

/** A focused text field other than a chat composer, such as search or the terminal. */
function focusedField(view: Window) {
  const field = view.document.activeElement;
  if (!field?.matches(FIELD) || field.closest(`${COMPOSER}, [data-citation-comment-editor]`))
    return null;
  return field as HTMLElement;
}

function insertIntoField(field: HTMLElement, text: string) {
  const { ownerDocument } = field;
  if (!field.isConnected) return false;
  const focused = ownerDocument.activeElement as HTMLElement | null;
  field.focus({ preventScroll: true });
  const inserted = ownerDocument.execCommand("insertText", false, text);
  if (focused && focused !== field) focused.focus({ preventScroll: true });
  return inserted;
}

const formatElapsed = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function VoicePill({
  note,
  level = 0,
  onCancel,
}: {
  /** Null while transcribing. */
  note: Note | null;
  level?: number;
  onCancel: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const saving = note === null;
  const startedAt = note?.startedAt ?? null;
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
  const starting = !saving && startedAt === null;
  const { status } = resolveSpeechPresentation(
    {
      phase: saving ? "transcribing" : starting ? "preparing" : "recording",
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
        onClick={onCancel}
      >
        <XIcon />
      </Button>
      <div
        className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
        role="status"
        aria-live={starting || saving ? "polite" : "off"}
        aria-label={status ?? undefined}
      >
        {note?.locked && (
          <LockKeyholeIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        )}
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {saving ? status : `${formatElapsed(elapsed)} / ${formatElapsed(limit)}`}
        </span>
        <div className="me-1.5 flex w-16 min-w-0 shrink grow">
          {saving ? <Spinner aria-hidden /> : <VoiceWaveform level={starting ? 0 : level} />}
        </div>
      </div>
      {note && (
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
  speech,
  captureSend,
  onAdvance,
  onInsert,
  onOpen,
  onAttach,
  ownsShortcut,
  enabled,
}: {
  draftTarget: ComposerThreadTarget;
  /** Transcribes on this Mac. */
  speech: LocalSpeech | null;
  enabled: boolean;
  ownsShortcut: () => boolean;
  /** Binds a send to the thread on screen now, for use after another one replaced it. */
  captureSend: () => Send | null;
  onAdvance: () => void;
  /** Adds the transcript to the draft and returns its full text, or null once the draft is gone. */
  onInsert: (text: string, target: ComposerThreadTarget) => string | null;
  onOpen: () => void;
  /** Keeps the audio when it could not be transcribed. */
  onAttach: (file: File, target: ComposerThreadTarget) => Promise<void>;
}) {
  const view = useOwnerWindow();
  const draftKey = composerTargetKey(draftTarget);
  // Read when a recording ends; by the time its text arrives these props belong to another draft.
  const readOrigin = useStableCallback(() => ({ target: draftTarget, speech, onOpen }));
  const canStart = useStableCallback(() => {
    if (focusedField(view)) return true;
    if (!enabled || !ownsShortcut()) return false;
    const modal = view.document.querySelector('[aria-modal="true"]');
    const comment = view.document.activeElement?.closest("[data-citation-comment-editor]");
    return !modal || (comment != null && modal.contains(comment));
  });
  const capture = useStableCallback(captureSend);
  const advance = useStableCallback(onAdvance);
  const insert = useStableCallback(onInsert);
  const attach = useStableCallback(onAttach);
  const owns = useStableCallback(ownsShortcut);
  const resolve = useMessages();
  const translate = useStableCallback((text: MarkedText) => resolveMarkedText(text, resolve));
  const [note, setNote] = useState<Note | null>(null);
  const [level, setLevel] = useState(0);
  const pending = useSyncExternalStore(subscribeTranscribing, () =>
    transcribing.findLast((entry) => entry.draftKey === draftKey),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the window shortcut and microphone for exactly one draft
  useLayoutEffect(() => {
    let current:
      | (ActiveNote & { finishAndSend: (send: Send | null) => boolean; field: HTMLElement | null })
      | null = null;
    let hold: "foreground" | "background" | undefined;
    let lastTap = -Infinity;
    let interruptTimer: number | undefined;
    const selecting = new Set<string>();
    const clearInterrupt = () => {
      window.clearTimeout(interruptTimer);
      interruptTimer = undefined;
    };
    // The modifier event can arrive just before the desktop capture request.
    const interruptHold = () => {
      if (!current || current.locked || selecting.size || interruptTimer !== undefined) return;
      interruptTimer = window.setTimeout(() => current?.cancel(), 350);
    };
    const start = (locked: boolean) => {
      // Save through the citation editor before attachment insertion moves focus into the prompt.
      const comment = view.document.activeElement?.closest("[data-citation-comment-editor]");
      if (comment) {
        const save = comment.querySelector<HTMLButtonElement>("[data-citation-save]");
        if (!save || save.disabled || comment.querySelector("textarea[readonly]")) return;
        save.click();
      }
      const field = comment ? null : focusedField(view);
      const statusKey = field ? null : draftKey;
      const { target, speech, onOpen: open } = readOrigin();
      speech?.prewarm();
      const abort = new AbortController();
      const { signal } = abort;
      let limitTimer: number | undefined;
      const captures: Promise<void>[] = [];
      const cancel = () => {
        if (signal.aborted) return;
        abort.abort();
        window.clearTimeout(limitTimer);
        microphone.cancelRecording();
        if (recorder.uri) microphone.deleteRecording(recorder.uri);
        if (recording?.cancel === cancel) {
          setVoiceSnapShotReader(undefined);
          setRecording(null);
        }
        // While this one is transcribed, the next recording may already be running.
        if (current?.cancel === cancel) {
          clearInterrupt();
          selecting.clear();
          current = null;
          hold = undefined;
          lastTap = -Infinity;
        }
        setNote((note) => (note?.cancel === cancel ? null : note));
      };
      const fail = (text: MarkedText) => {
        if (signal.aborted) return;
        cancel();
        toastManager.add({ type: "error", title: translate(text) });
      };
      const reportUnsent = (text: MarkedText) =>
        toastManager.add({
          type: "error",
          title: translate(text),
          timeout: 0,
          actionProps: { children: translate([msg("Open draft")]), onClick: open },
        });
      const deliver = async (job: Transcribing, samples: Float32Array, stop: AbortSignal) => {
        const text = speech ? await speech.transcribe(samples, stop).catch(() => null) : null;
        if (text === null) {
          if (stop.aborted) return;
          const file = recordingFile(encodeSpeechWav(samples));
          await attach(file, target);
          protectPendingVoiceNote(file);
          reportUnsent([
            msg("Voice transcription failed. Check the destination in Settings → Voice."),
          ]);
          return;
        }
        // Screenshots taken while talking belong to the same message.
        await Promise.all(captures);
        if (stop.aborted) return;
        if (!text) {
          // Holding Right Command without talking is not an error, unless a message was meant to go.
          if (job.send) reportUnsent([msg("No speech recognized. Try again.")]);
          return;
        }
        if (field && insertIntoField(field, text)) return;
        const prompt = insert(text, target);
        // Off the list first, so Enter in the sent draft is an ordinary Enter again.
        setTranscribing(transcribing.filter((entry) => entry !== job));
        if (prompt !== null && job.send?.(prompt) === false)
          reportUnsent([msg("Message not sent")]);
      };
      const finish = (send: Send | null = null) => {
        if (signal.aborted) return false;
        if (interruptTimer !== undefined) {
          cancel();
          return false;
        }
        if (current?.startedAt == null) {
          fail([msg("No audio was recorded. Try again.")]);
          return false;
        }
        window.clearTimeout(limitTimer);
        setVoiceSnapShotReader(undefined);
        setRecording(null);
        current = null;
        hold = undefined;
        setNote(null);
        const stop = new AbortController();
        const job: Transcribing = { draftKey, statusKey, send, cancel: () => stop.abort() };
        setTranscribing([...transcribing, job]);
        holdDesktopActivity(stop.signal);
        void (async () => {
          await recorder.stop();
          const uri = recorder.uri;
          const samples = uri ? new Float32Array(await (await fetch(uri)).arrayBuffer()) : null;
          if (stop.signal.aborted) return;
          if (
            !samples ||
            samples.length < 1600 ||
            !samples.some((sample) => Math.abs(sample) > 0.0001)
          ) {
            fail([msg("No audio was recorded. Try again.")]);
            return;
          }
          await deliver(job, samples, stop.signal);
        })()
          .catch(() => reportUnsent([msg("Unable to add to chat")]))
          .finally(() => {
            abort.abort();
            stop.abort();
            if (recorder.uri) microphone.deleteRecording(recorder.uri);
            setTranscribing(transcribing.filter((entry) => entry !== job));
          });
        return true;
      };
      const microphone = createBrowserPcmCapture({
        getMicrophoneId: chooseRecordingMicrophone,
        onLevel: setLevel,
        onError: (failure) => fail(failure.i18nMessage ?? [failure.message]),
      });
      const { recorder } = microphone;
      const note = {
        locked,
        cancel,
        finish: () => void finish(),
        finishAndSend: finish,
        field,
        statusKey,
      };
      current = { ...note, startedAt: null };
      setRecording(current);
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
            captures.push(promise);
            return {
              target,
              settled: () => {
                selecting.delete(id);
                resolve();
              },
            };
          });
          limitTimer = window.setTimeout(note.finish, limit * 1_000);
          current = { ...note, startedAt: Date.now() };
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
    const down = (event: KeyboardEvent, background = false) => {
      if (event.key === "Enter") {
        if (event.repeat && enterHeld) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        enterHeld = false;
      }
      // Karabiner can emit F18 in place of Right Command, leaving Enter and Slash unmodified.
      const chord = event.metaKey || hold === "foreground";
      const target = isElementOfAnyWindow(event.target) ? event.target : null;
      const queued = transcribing.findLast((entry) => entry.draftKey === draftKey);
      if (
        (current || (queued && owns())) &&
        (event.key === "Enter" || (current && chord && event.code === "Slash")) &&
        (chord || !target || target === view.document.body || target.closest(COMPOSER)) &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.repeat) return;
        enterHeld = event.key === "Enter";
        if (current) {
          if (current.startedAt === null) return;
          clearInterrupt();
          // A search box or terminal only receives the text.
          const intoField = current.field !== null;
          if (current.finishAndSend(intoField ? null : capture()) && chord && !intoField) advance();
        } else if (queued && !queued.send) {
          queued.send = capture();
          if (chord) advance();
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
        if (!tap) hold = background ? "background" : "foreground";
        start(tap);
      } else {
        lastTap = -Infinity;
        if (event.metaKey) interruptHold();
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.key !== "F18" || !current || hold !== "foreground") return;
      current.finish();
      hold = undefined;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const blur = () => {
      hold = undefined;
      lastTap = -Infinity;
      if (current && !current.locked) current.finish();
    };
    const background = (event: Event) => {
      const action: unknown = (event as CustomEvent<unknown>).detail;
      if (action === "reset") lastTap = -Infinity;
      if (action === "interrupt" && hold === "background") interruptHold();
      if (action === "release" || action === "cancel") {
        if (hold === "background" && current) {
          hold = undefined;
          if (action === "cancel") current.cancel();
          else current.finish();
        }
      } else if (action === "tap" || action === "hold") {
        if (!current) {
          const { popouts, workingKey } = useThreadPopoutStore.getState();
          const target = popouts.find((entry) => entry.key === workingKey)?.window ?? window;
          if (recording || target !== view) {
            lastTap = -Infinity;
            return;
          }
        }
        down(new KeyboardEvent("keydown", { key: action === "tap" ? "F17" : "F18" }), true);
      }
    };
    const takes = (window: Window) => window === view && (current !== null || canStart());
    forkVoiceOwners.add(takes);
    window.addEventListener("fork:voice", background);
    view.addEventListener("keydown", down, true);
    view.addEventListener("keyup", up, true);
    view.addEventListener("blur", blur);
    return () => {
      forkVoiceOwners.delete(takes);
      window.removeEventListener("fork:voice", background);
      view.removeEventListener("keydown", down, true);
      view.removeEventListener("keyup", up, true);
      view.removeEventListener("blur", blur);
      current?.cancel();
    };
  }, [draftKey, readOrigin, attach, capture, advance, insert, owns, canStart, translate, view]);

  const cancel = note?.cancel ?? pending?.cancel;
  if (!cancel) return null;
  return (
    <div className="flex justify-center py-1">
      <VoicePill key={note ? note.startedAt : "text"} note={note} level={level} onCancel={cancel} />
    </div>
  );
}
