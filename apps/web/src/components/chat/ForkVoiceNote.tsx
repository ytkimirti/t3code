import { msg } from "gt-react";
import { useLayoutEffect, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { m } from "../../i18n/messages";
import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import { createBrowserPcmCapture } from "../../speech/browserPcmCapture";
import { toastManager } from "../ui/toast";
import { ComposerSpeechRecordingPill } from "./ComposerSpeechButton";
import { pendingDraftWork } from "./pendingDraftWork";

const limit = 300;
// One recording per window, even if focus moves between main and side chat.
let recordingDraft: string | null = null;

function voiceFile(samples: Float32Array) {
  // The capture worklet delivers mono 16 kHz floats. Write a lossless PCM16 WAV.
  const buffer = new ArrayBuffer(44 + samples.length * 2);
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
  view.setUint32(40, buffer.byteLength - 44, true);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]!));
    view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  const duration = Math.ceil(samples.length / 16_000);
  return new File(
    [buffer],
    `Voice-${duration}s-${new Date().toISOString().slice(11, 23).replaceAll(":", "-")}.wav`,
    { type: "audio/wav" },
  );
}

type Note = {
  startedAt: number | null;
  finish: () => void;
  cancel: () => void;
};

export function ForkVoiceNote({
  draftKey,
  onAttach,
  ownsShortcut,
  enabled,
}: {
  draftKey: string;
  enabled: boolean;
  ownsShortcut: () => boolean;
  onAttach: (file: File) => Promise<void>;
}) {
  const canStart = useStableCallback(
    () => enabled && ownsShortcut() && !document.querySelector('[aria-modal="true"]'),
  );
  const attach = useStableCallback(onAttach);
  const [note, setNote] = useState<Note | null>(null);
  const [level, setLevel] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the window shortcut and microphone for exactly one draft
  useLayoutEffect(() => {
    let current: Note | null = null;
    let holding = false;
    const start = () => {
      const abort = new AbortController();
      const { signal } = abort;
      let finishing = false;
      const cancel = () => {
        if (signal.aborted) return;
        abort.abort();
        capture.cancelRecording();
        if (recorder.uri) capture.deleteRecording(recorder.uri);
        recordingDraft = null;
        current = null;
        holding = false;
        pendingDraftWork.end(draftKey);
        setNote(null);
      };
      const fail = (title: string) => {
        if (signal.aborted) return;
        cancel();
        toastManager.add({ type: "error", title });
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
          fail(m(msg("No audio was recorded. Try again.")));
          return;
        }
        await attach(voiceFile(samples));
        cancel();
      };
      const finish = () => {
        if (finishing || signal.aborted) return;
        if (current?.startedAt == null) {
          fail(m(msg("No audio was recorded. Try again.")));
          return;
        }
        finishing = true;
        void save().catch(() => fail(m(msg("Unable to add to chat"))));
      };
      const capture = createBrowserPcmCapture({
        getMicrophoneId: chooseRecordingMicrophone,
        onLevel: setLevel,
        onDurationLimit: finish,
        onError: fail,
      });
      const { recorder } = capture;
      recordingDraft = draftKey;
      pendingDraftWork.begin(draftKey);
      current = { startedAt: null, cancel, finish };
      setNote(current);
      void recorder
        .prepareToRecordAsync(signal)
        .then(() => {
          if (signal.aborted) return;
          recorder.record({ forDuration: limit });
          current = { startedAt: Date.now(), cancel, finish };
          setNote(current);
        })
        .catch(() =>
          fail(
            m(
              msg(
                "Microphone access is required for voice input. Allow access in your browser or system settings and try again.",
              ),
            ),
          ),
        );
    };
    const down = (event: KeyboardEvent) => {
      if (current && event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        current.cancel();
        return;
      }
      // Karabiner resolves Command chords first. F17 toggles; F18 is down only while held.
      if (event.key === "F17" || event.key === "F18") {
        if (!current && (recordingDraft !== null || !canStart())) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.repeat) return;
        if (event.key === "F17" && current) current.finish();
        else if (!current) {
          holding = event.key === "F18";
          start();
        }
      } else if (holding && event.metaKey) current?.cancel();
    };
    const up = (event: KeyboardEvent) => {
      if (event.key !== "F18" || !holding) return;
      holding = false;
      current?.finish();
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const blur = () => current?.finish();
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      current?.cancel();
    };
  }, [draftKey, attach, canStart]);

  if (!note) return null;
  return (
    <div className="flex justify-center py-1">
      <ComposerSpeechRecordingPill
        state={{
          phase: note.startedAt === null ? "preparing" : "recording",
          error: null,
          errorAction: null,
        }}
        progress={null}
        finishShortcutLabel="⌘"
        cancelShortcutLabel="Esc"
        level={level}
        recordingStartedAt={note.startedAt}
        recordingLimitSeconds={limit}
        onStart={() => {}}
        onStop={note.finish}
        onCancel={note.cancel}
        onSkipPostProcessing={() => {}}
      />
    </div>
  );
}
