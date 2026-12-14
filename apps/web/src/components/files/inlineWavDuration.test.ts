import { expect, it, vi } from "vite-plus/test";
import { inlineWavDuration } from "./inlineWavDuration";

it("reads a bounded WAV header even with padded metadata before the audio", async () => {
  const bytes = new Uint8Array(54);
  const view = new DataView(bytes.buffer);
  const write = (offset: number, tag: string) => bytes.set(new TextEncoder().encode(tag), offset);
  write(0, "RIFF");
  write(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint32(28, 264600, true);
  write(36, "JUNK");
  view.setUint32(40, 1, true);
  write(46, "data");
  view.setUint32(50, 264600 * 30, true);
  using request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(bytes, { status: 206, headers: { "content-length": String(bytes.length) } }),
    );
  const { signal } = new AbortController();
  expect(await inlineWavDuration("/clip.wav", signal)).toBe(30);
  expect(request).toHaveBeenCalledWith("/clip.wav", { headers: { Range: "bytes=0-1023" }, signal });
});

it("recognizes FFmpeg's extensible 24-bit PCM header", async () => {
  const header = Uint8Array.from(
    atob(
      "UklGRo4TCABXQVZFZm10ICgAAAD+/wIARKwAAJgJBAAGABgAFgAYAAMAAAABAAAAAAAQAIAAAKoAOJtxTElTVBoAAABJTkZPSVNGVA0AAABMYXZmNjEuNy4xMDMAAGRhdGEwEwgA",
    ),
    (char) => char.charCodeAt(0),
  );
  using _request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(header, { status: 206, headers: { "content-length": String(header.length) } }),
    );
  expect(await inlineWavDuration("/clip.wav", new AbortController().signal)).toBe(2);
});

it("cancels the body instead of downloading a full file when a proxy ignores Range", async () => {
  const cancel = vi.fn();
  using _request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(new ReadableStream({ cancel })));
  expect(await inlineWavDuration("/clip.wav", new AbortController().signal)).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
});
