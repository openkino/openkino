/** Bounded container/header inspection for owned references. Unsupported or
 * truncated files return undefined; never price from untrusted client metadata. */
export function referenceDuration(buffer: ArrayBuffer, mime: string): number | undefined {
  const b = new Uint8Array(buffer),
    v = new DataView(buffer),
    ascii = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  const positive = (n: number) => (Number.isFinite(n) && n > 0 && n <= 86400 ? n : undefined);
  try {
    if (/audio\/(?:x-)?wav/.test(mime) && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') {
      let rate = 0,
        size = 0,
        align = 0;
      for (let i = 12; i + 8 <= b.length;) {
        const n = v.getUint32(i + 4, true);
        if (i + 8 + n > b.length) return;
        if (ascii(i, 4) === 'fmt ' && n >= 16) {
          const format = v.getUint16(i + 8, true),
            channels = v.getUint16(i + 10, true),
            sampleRate = v.getUint32(i + 12, true),
            bits = v.getUint16(i + 22, true);
          align = v.getUint16(i + 20, true);
          rate = v.getUint32(i + 16, true);
          if (
            ![1, 3].includes(format) ||
            channels < 1 ||
            channels > 8 ||
            sampleRate < 8000 ||
            sampleRate > 384000 ||
            ![8, 16, 24, 32, 64].includes(bits) ||
            align !== (channels * bits) / 8 ||
            rate !== sampleRate * align
          )
            return;
        }
        if (ascii(i, 4) === 'data') size += n;
        i += 8 + n + (n % 2);
      }
      return align && size % align === 0 ? positive(size / rate) : undefined;
    }
    if (/(?:video\/(?:mp4|quicktime)|audio\/mp4)/.test(mime)) {
      const scan = (start: number, end: number, depth = 0): number | undefined => {
        if (depth > 3) return;
        for (let i = start; i + 8 <= end;) {
          let n = v.getUint32(i),
            head = 8;
          if (n === 1) {
            n = Number(v.getBigUint64(i + 8));
            head = 16;
          }
          if (n === 0) n = end - i;
          if (!Number.isSafeInteger(n) || n < head || i + n > end) return;
          const type = ascii(i + 4, 4),
            p = i + head;
          if (type === 'moov') {
            const seconds = scan(p, i + n, depth + 1);
            if (seconds) return seconds;
          }
          if (type === 'mvhd') {
            const version = v.getUint8(p),
              scale = v.getUint32(p + (version === 1 ? 20 : 12));
            const duration = version === 1 ? Number(v.getBigUint64(p + 24)) : v.getUint32(p + 16);
            return positive(duration / scale);
          }
          i += n;
        }
        return undefined;
      };
      return scan(0, b.length);
    }
    if (mime === 'audio/mpeg') {
      let i = 0,
        seconds = 0,
        frames = 0;
      if (ascii(0, 3) === 'ID3') {
        if (b.length < 10 || [...b.subarray(6, 10)].some(n => n > 127)) return;
        i = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]) + (b[5] & 16 ? 10 : 0);
      }
      while (i + 4 <= b.length) {
        if (ascii(i, 3) === 'TAG' && b.length - i === 128) break;
        if (b[i] !== 255 || (b[i + 1] & 224) !== 224) return;
        const version = (b[i + 1] >> 3) & 3,
          layer = (b[i + 1] >> 1) & 3,
          index = b[i + 2] >> 4,
          sample = (b[i + 2] >> 2) & 3;
        if (version === 1 || layer !== 1 || index === 0 || index === 15 || sample === 3) return;
        const rate = [44100, 48000, 32000][sample] / (version === 3 ? 1 : version === 2 ? 2 : 4);
        const kbps = (
          version === 3
            ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
            : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
        )[index];
        const size = Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / rate) + ((b[i + 2] >> 1) & 1);
        if (i + size > b.length) return;
        seconds += (version === 3 ? 1152 : 576) / rate;
        frames++;
        i += size;
      }
      return frames ? positive(seconds) : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
