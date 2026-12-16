import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const patch = 'scripts/asr-source-time-json.patch';

describe('asr source-time JSON patch', () => {
  it('is the patch both prepare and packaging hash', () => {
    expect(fs.existsSync(patch)).toBe(true);
    const prepare = fs.readFileSync('scripts/prepare/prepare-local-asr.mjs', 'utf8');
    const packaging = fs.readFileSync('scripts/package/package-desktop.mjs', 'utf8');
    expect(prepare).toContain('scripts/asr-source-time-json.patch');
    expect(packaging).toContain('../asr-source-time-json.patch');
    const text = fs.readFileSync(patch, 'utf8');
    expect(text).toContain('"token_time_space", "original-source"');
    expect(text).toContain('whisper_full_get_token_t0');
    expect(text).toContain('whisper_full_map_token_time');
    expect(text).toContain('vad_segments');
  });

  it('ships the Silero VAD license that prepare:asr copies into the runtime', () => {
    const license = 'apps/desktop/renderer/shared-ui/vendor/silero/LICENSE';
    const prepare = fs.readFileSync('scripts/prepare/prepare-local-asr.mjs', 'utf8');
    expect(prepare).toContain('apps/desktop/renderer/shared-ui/vendor/silero/LICENSE');
    expect(fs.readFileSync(license, 'utf8')).toMatch(/^MIT License\n\nCopyright \(c\) 2020-present Silero Team\n/);
  });

  it('applies onto the pinned whisper.cpp checkout when that checkout is present', () => {
    const source = 'release/asr-whisper-cpp';
    if (!fs.existsSync(path.join(source, 'examples/cli/cli.cpp'))) return;
    expect(() =>
      execFileSync('git', ['apply', '--check', '--directory', source, patch], { encoding: 'utf8' }),
    ).not.toThrow();
  });
});
