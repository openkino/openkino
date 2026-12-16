/** Bounded MP4/QuickTime track inspection for billing metadata. Never trust
 * caller dimensions/fps. Fragmented/malformed/unsupported tracks stay unknown. */
export function referenceVideoInfo(
  buffer: ArrayBuffer,
): { width: number; height: number; fps: number; frameCount: number } | undefined {
  const v = new DataView(buffer),
    b = new Uint8Array(buffer);
  const text = (p: number, n: number) => String.fromCharCode(...b.subarray(p, p + n));
  type Box = { type: string; start: number; end: number };
  const boxes = (start: number, end: number): Box[] => {
    const out: Box[] = [];
    for (let p = start; p + 8 <= end;) {
      let size = v.getUint32(p),
        head = 8;
      if (size === 1) {
        if (p + 16 > end) throw Error();
        size = Number(v.getBigUint64(p + 8));
        head = 16;
      }
      if (size === 0) size = end - p;
      if (!Number.isSafeInteger(size) || size < head || p + size > end || out.length > 10000) throw Error();
      out.push({ type: text(p + 4, 4), start: p + head, end: p + size });
      p += size;
    }
    return out;
  };
  const child = (box: Box, type: string) => boxes(box.start, box.end).find(x => x.type === type);
  try {
    const moov = boxes(0, b.length).find(x => x.type === 'moov');
    if (!moov) return;
    for (const track of boxes(moov.start, moov.end).filter(x => x.type === 'trak')) {
      const tkhd = child(track, 'tkhd'),
        mdia = child(track, 'mdia');
      if (!tkhd || !mdia) continue;
      const hdlr = child(mdia, 'hdlr'),
        mdhd = child(mdia, 'mdhd'),
        minf = child(mdia, 'minf');
      if (!hdlr || hdlr.start + 12 > hdlr.end || text(hdlr.start + 8, 4) !== 'vide' || !mdhd || !minf) continue;
      if (tkhd.end - tkhd.start < 84 || mdhd.end - mdhd.start < 24) return;
      const width = v.getUint32(tkhd.end - 8) / 65536,
        height = v.getUint32(tkhd.end - 4) / 65536;
      const version = v.getUint8(mdhd.start),
        timePos = mdhd.start + (version === 1 ? 20 : 12);
      if (![0, 1].includes(version) || timePos + 4 > mdhd.end) return;
      const timescale = v.getUint32(timePos),
        stbl = child(minf, 'stbl'),
        stts = stbl && child(stbl, 'stts');
      if (!stts || stts.start + 8 > stts.end || !timescale) return;
      const entries = v.getUint32(stts.start + 4);
      if (entries > 100000 || stts.start + 8 + entries * 8 > stts.end) return;
      let frames = 0,
        ticks = 0;
      for (let i = 0; i < entries; i++) {
        const p = stts.start + 8 + i * 8,
          count = v.getUint32(p),
          delta = v.getUint32(p + 4);
        if (!delta) return;
        frames += count;
        ticks += count * delta;
      }
      const fps = (frames * timescale) / ticks;
      if (
        !Number.isSafeInteger(frames) ||
        !Number.isSafeInteger(ticks) ||
        frames < 1 ||
        !Number.isFinite(fps) ||
        fps <= 0 ||
        fps > 1000 ||
        width < 1 ||
        height < 1 ||
        width > 32768 ||
        height > 32768
      )
        return;
      return { width, height, fps, frameCount: frames };
    }
  } catch {
    return undefined;
  }
  return undefined;
}
