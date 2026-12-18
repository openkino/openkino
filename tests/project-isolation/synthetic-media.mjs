// Output inspection is independent of the provider, Studio and export receipts.
// Match the decoded glyphs against uncompressed originals and measure audio
// from decoded samples. A matching container header alone is insufficient.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { digest } from './export-fixture.mjs';

const labels = {
  A1: ['#b82f57', 360],
  A2: ['#ac4e13', 480],
  A3: ['#803186', 600],
  B1: ['#1b5bac', 720],
  B2: ['#0e7763', 840],
  B3: ['#4c45af', 960],
};
const letters = {
  A: 'M0 75L28 0H40L68 75M13 49H55',
  B: 'M0 0H32Q57 0 57 19Q57 37 32 37H0M32 37Q62 37 62 56Q62 75 32 75H0V0',
  1: 'M8 17L30 0H33V75M10 75H55',
  2: 'M2 17Q8 0 30 0Q58 0 58 19Q58 31 42 43L2 72V75H60',
  3: 'M2 0H57V3L29 32H35Q60 32 60 52Q60 75 30 75Q12 75 2 62',
};

function slate(key) {
  const [letter, number] = key;
  const [color] = labels[key];
  const ticks = [1, 2, 3]
    .map(
      i =>
        '<rect x="' +
        (86 + i * 31) +
        '" y="151" width="24" height="4" rx="2" opacity="' +
        (i === Number(number) ? 1 : 0.35) +
        '"/>',
    )
    .join('');
  return Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="' +
      color +
      '"/>' +
      '<g fill="none" stroke="white" stroke-linejoin="round" stroke-width="13" stroke-linecap="square">' +
      '<path transform="translate(82 46)" d="' +
      letters[letter] +
      '"/><path transform="translate(180 46)" d="' +
      letters[number] +
      '"/></g>' +
      '<g fill="white">' +
      ticks +
      '<circle cx="26" cy="24" r="5"/>' +
      (letter === 'B' ? '<circle cx="41" cy="24" r="5"/>' : '') +
      '</g></svg>',
  );
}

const run = (cwd, name, ...args) =>
  execFileSync('/opt/homebrew/bin/' + name, ['-v', 'error', ...args], {
    cwd,
    env: { HOME: cwd, TMPDIR: cwd, PATH: '/opt/homebrew/bin:/usr/bin:/bin' },
    timeout: 5000,
    maxBuffer: 40 * 1024 * 1024,
  });
export async function inputs(folder) {
  const media = {};
  for (const [key, [color, hz]] of Object.entries(labels)) {
    const file = key + '.mp4';
    const png = key + '.png';
    await writeFile(path.join(folder, png), await sharp(slate(key)).png().toBuffer(), { flag: 'wx' });
    run(
      folder,
      'ffmpeg',
      '-nostdin',
      '-n',
      '-loop',
      '1',
      '-framerate',
      '30',
      '-protocol_whitelist',
      'file,pipe',
      '-i',
      png,
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=' + hz + ':sample_rate=48000:duration=2',
      '-t',
      '2',
      '-c:v',
      'libx264',
      '-threads',
      '2',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '12',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      file,
    );
    const probe = await inspect(folder, file);
    assert.deepEqual(
      probe.segments.map(s => s.label),
      [key],
    );
    media[key] = { key, file, color, hz, ...probe };
  }
  return media;
}

async function reference() {
  return Promise.all(
    Object.keys(labels).map(async key => [key, await sharp(slate(key)).removeAlpha().raw().toBuffer()]),
  );
}

const stride = 320 * 180 * 3;

function classify(frame, refs) {
  const candidates = refs.map(([label, ideal]) => {
    let total = 0,
      both = 0,
      delta = 0;
    for (let i = 0; i < stride; i += 3) {
      // Saturated backgrounds stay below this threshold in every channel.
      const lit = frame[i] > 200 && frame[i + 1] > 200 && frame[i + 2] > 200;
      const white = ideal[i] > 200 && ideal[i + 1] > 200 && ideal[i + 2] > 200;
      if (lit || white) total++;
      if (lit && white) both++;
      delta +=
        Math.abs(frame[i] - ideal[i]) + Math.abs(frame[i + 1] - ideal[i + 1]) + Math.abs(frame[i + 2] - ideal[i + 2]);
    }
    return { label, overlap: both / total, delta: delta / stride };
  });
  const best = candidates.sort((a, b) => a.delta - b.delta)[0];
  assert.ok(best.delta < 8 && best.overlap > 0.9, JSON.stringify(best));
  return best;
}

function frequency(samples) {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  const candidates = Object.values(labels).map(([, hz]) => {
    let re = 0,
      im = 0;
    for (let i = 0; i < samples.length; i++) {
      const angle = (2 * Math.PI * hz * i) / 48000;
      re += samples[i] * Math.cos(angle);
      im += samples[i] * Math.sin(angle);
    }
    return { hz, fraction: (2 * (re * re + im * im)) / (energy * samples.length) };
  });
  return { ...candidates.sort((a, b) => b.fraction - a.fraction)[0], rms: Math.sqrt(energy / samples.length) };
}

export async function inspect(folder, file) {
  const info = JSON.parse(
    run(folder, 'ffprobe', '-protocol_whitelist', 'file,pipe', '-show_streams', '-show_format', '-of', 'json', file),
  );
  assert.equal(info.streams.length, 2);
  const video = info.streams.find(s => s.codec_type === 'video');
  const audio = info.streams.find(s => s.codec_type === 'audio');
  assert.deepEqual([video.width, video.height], [320, 180]);
  const [n, d] = video.avg_frame_rate.split('/').map(Number);
  assert.equal(n / d, 30);
  const duration = Number(video.duration);
  assert.ok(Math.abs(Number(info.format.duration) - duration) <= 1 / 30);
  assert.ok(Math.abs(Number(audio.duration) - duration) <= 1 / 30);
  const decode = (...args) =>
    run(folder, 'ffmpeg', '-nostdin', '-xerror', '-protocol_whitelist', 'file,pipe', '-i', file, ...args, 'pipe:1');
  const rgb = decode('-map', '0:v:0', '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo');
  const raw = decode('-map', '0:a:0', '-ar', '48000', '-ac', '1', '-f', 'f32le');
  const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const frames = rgb.length / stride;
  assert.equal(frames, 30 * duration);
  assert.ok(Math.abs(pcm.length / 48000 - duration) <= 1 / 30);
  const refs = await reference();
  const segments = [];
  for (let i = 0; i < frames; i++) {
    const match = classify(rgb.subarray(i * stride, (i + 1) * stride), refs);
    const tone = frequency(pcm.subarray(i * 1600, (i + 1) * 1600));
    assert.equal(tone.hz, labels[match.label][1], JSON.stringify({ file, i, match, tone }));
    assert.ok(tone.rms > 0.02 && tone.fraction > 0.55, JSON.stringify({ file, i, tone }));
    if (segments.at(-1)?.label !== match.label)
      segments.push({
        label: match.label,
        startFrame: i,
        at: i / 30,
        hz: tone.hz,
        frames: 0,
        minOverlap: 1,
        minEnergyFraction: 1,
        minRms: 1,
      });
    const s = segments.at(-1);
    s.frames++;
    s.minOverlap = Math.min(s.minOverlap, match.overlap);
    s.minEnergyFraction = Math.min(s.minEnergyFraction, tone.fraction);
    s.minRms = Math.min(s.minRms, tone.rms);
  }
  assert.ok(
    segments.every(s => s.frames === 60),
    JSON.stringify(segments),
  );
  const bytes = await readFile(path.join(folder, file));
  return {
    file,
    sha: digest(bytes),
    size: bytes.length,
    duration,
    frames,
    audioSeconds: Number(audio.duration),
    audioSamples: pcm.length,
    segments,
  };
}
