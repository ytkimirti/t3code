// Cover ordinary PCM headers plus short metadata chunks without letting each visible
// player start an open-ended media request.
const HEADER_BYTES = 1024;

export async function inlineWavDuration(src: string, signal: AbortSignal) {
  const response = await fetch(src, {
    headers: { Range: `bytes=0-${HEADER_BYTES - 1}` },
    signal,
  });
  const length = Number(response.headers.get("content-length"));
  if (response.status !== 206 || !(length > 0 && length <= HEADER_BYTES)) {
    await response.body?.cancel();
    return null;
  }
  const view = new DataView(await response.arrayBuffer());
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(view.buffer, offset, 4));
  if (view.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let byteRate = 0;
  for (let offset = 12; offset + 8 <= view.byteLength;) {
    const kind = tag(offset);
    const size = view.getUint32(offset + 4, true);
    offset += 8;
    if (kind === "fmt ") {
      if (size < 16 || offset + 16 > view.byteLength) return null;
      let format = view.getUint16(offset, true);
      if (format === 0xfffe) {
        // WAVE_FORMAT_EXTENSIBLE stores the format in the SubFormat GUID.
        if (size < 40 || offset + 40 > view.byteLength) return null;
        format = view.getUint32(offset + 24, true);
      }
      if (format !== 1 && format !== 3) return null;
      byteRate = view.getUint32(offset + 8, true);
    } else if (kind === "data") {
      return byteRate > 0 && size > 0 && size !== 0xffffffff ? size / byteRate : null;
    }
    offset += size + (size % 2);
  }
  return null;
}
