import { useEffect, useState } from "react";

// Keep just the peaks through the draft → pending → uploaded handoff, never the audio.
const peaks = new Map<string, number[]>();
export const waveformBars = Array.from({ length: 36 }, (_, i) => String(i));

export function recordingFile(
  wav: Uint8Array<ArrayBuffer>,
  marked?: { name: string; cues: Uint8Array<ArrayBuffer> },
) {
  const name = marked?.name ?? `recording-${Date.now()}.wav`;
  const file = new File(marked ? [wav, marked.cues] : [wav], name, { type: "audio/wav" });
  peaks.set(name, recordingPeaks(wav.buffer, wav.byteOffset, wav.byteLength));
  if (peaks.size > 64) peaks.delete(peaks.keys().next().value!);
  return file;
}

function recordingPeaks(buffer: ArrayBuffer, offset = 0, length = buffer.byteLength) {
  if (length <= 44 || length % 2 !== 0) return [];
  // A Mac recording can carry screenshot cue points after its PCM data.
  const bytes = new DataView(buffer, offset, length).getUint32(40, true);
  if (bytes > length - 44 || bytes % 2 !== 0) return [];
  const samples = new Int16Array(buffer, offset + 44, bytes / 2);
  const bars = waveformBars.length;
  const values = waveformBars.map((_, i) => {
    const end = Math.floor(((i + 1) * samples.length) / bars);
    let energy = 0;
    for (let j = Math.floor((i * samples.length) / bars); j < end; j++) {
      energy += samples[j]! ** 2;
    }
    return energy;
  });
  const max = Math.max(1, ...values);
  return values.map((peak) => Math.sqrt(peak / max));
}

export function useVoiceSource(
  name: string,
  duration: number | null | undefined,
  file: File | null | undefined,
  src: string | undefined,
  /** The recording from the media cache; it finishes downloading after an unmount. */
  loadKept?: () => Promise<Blob | null>,
) {
  const cached = peaks.get(name);
  const [preview, setPreview] = useState<{
    source: File | string;
    url: string;
    peaks: number[];
  } | null>(null);
  const source = file ?? src;
  const compressed = name.endsWith(".m4a");
  const stream =
    typeof source === "string" && (compressed || cached !== undefined || (duration ?? 0) > 60);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the local playback URL and aborts history reads on unmount
  useEffect(() => {
    if (duration == null || !source || stream) return;
    const controller = new AbortController();
    let url: string | undefined;
    async function read(input: string): Promise<Blob> {
      const kept = await loadKept?.();
      if (kept) return kept;
      const response = await fetch(input, { signal: controller.signal });
      if (!response.ok) throw new Error("Audio unavailable");
      return response.blob();
    }
    async function load(input: File | string) {
      const blob = typeof input === "string" ? await read(input) : input;
      const values = compressed ? [] : (cached ?? recordingPeaks(await blob.arrayBuffer()));
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setPreview({ source: input, url, peaks: values });
    }
    void load(source).catch(() => {
      if (!controller.signal.aborted && typeof source === "string")
        setPreview({ source, url: source, peaks: [] });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [cached, compressed, duration, loadKept, source, stream]);

  if (preview && preview.source === source) return preview;
  return { url: duration == null || stream ? src : undefined, peaks: cached };
}
