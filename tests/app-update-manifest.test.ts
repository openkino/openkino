import { describe, expect, it } from 'vitest';
import { compareSemver, isAllowedDownloadUrl, resolveManualUpdate } from '../apps/desktop/main/app/app-update-manifest';

const sampleManifest = {
  available: true,
  version: '0.2.0',
  publishedAt: '2026-12-11T00:00:00Z',
  macArm64: {
    fileName: 'OpenKino-0.2.0-arm64.dmg',
    url: '/api/releases/download?file=OpenKino-0.2.0-arm64.dmg',
    bytes: 590_000_000,
    sizeMb: 563,
  },
  macIntel: {
    fileName: 'OpenKino-0.2.0-x64.dmg',
    url: '/api/releases/download?file=OpenKino-0.2.0-x64.dmg',
    bytes: 595_000_000,
    sizeMb: 567,
  },
  winX64: {
    fileName: 'OpenKino-0.2.0-win32-x64.zip',
    url: '/api/releases/download?file=OpenKino-0.2.0-win32-x64.zip',
    bytes: 805_000_000,
    sizeMb: 768,
  },
};

describe('compareSemver', () => {
  it('compares major, minor, and patch numerically', () => {
    expect(compareSemver('0.2.0', '0.1.0')).toBeGreaterThan(0);
    expect(compareSemver('0.10.0', '0.2.0')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '0.99.99')).toBeGreaterThan(0);
    expect(compareSemver('0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('0.1.0', '0.2.0')).toBeLessThan(0);
  });

  it('handles prerelease precedence and build metadata per SemVer 2.0.0', () => {
    expect(compareSemver('0.2.0', '0.2.0-beta.1')).toBeGreaterThan(0);
    expect(compareSemver('0.2.0-beta.1', '0.2.0')).toBeLessThan(0);
    expect(compareSemver('0.2.0-beta.10', '0.2.0-beta.2')).toBeGreaterThan(0);
    expect(compareSemver('0.2.0-alpha.1', '0.2.0-beta.1')).toBeLessThan(0);
    expect(compareSemver('0.2.0-alpha', '0.2.0-alpha.1')).toBeLessThan(0);
    expect(compareSemver('0.2.0-1', '0.2.0-alpha')).toBeLessThan(0);
    expect(compareSemver('0.2.0+build.1', '0.2.0+build.2')).toBe(0);
  });

  it('rejects invalid semver strings', () => {
    expect(() => compareSemver('invalid', '0.1.0')).toThrow();
    expect(() => compareSemver('0.1', '0.1.0')).toThrow();
  });
});

describe('resolveManualUpdate', () => {
  it('selects macArm64, macIntel, and winX64 and resolves relative download URLs', () => {
    expect(resolveManualUpdate(sampleManifest, '0.1.0', 'darwin', 'arm64')).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://openkino.app/api/releases/download?file=OpenKino-0.2.0-arm64.dmg',
    });

    expect(resolveManualUpdate(sampleManifest, '0.1.0', 'darwin', 'x64')).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://openkino.app/api/releases/download?file=OpenKino-0.2.0-x64.dmg',
    });

    expect(resolveManualUpdate(sampleManifest, '0.1.0', 'win32', 'x64')).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://openkino.app/api/releases/download?file=OpenKino-0.2.0-win32-x64.zip',
    });

    // Windows 11 ARM runs the portable x64 build under Prism.
    expect(resolveManualUpdate(sampleManifest, '0.1.0', 'win32', 'arm64')).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://openkino.app/api/releases/download?file=OpenKino-0.2.0-win32-x64.zip',
    });
  });

  it('returns null for same, older, unavailable, or invalid manifests', () => {
    expect(resolveManualUpdate(sampleManifest, '0.2.0', 'win32', 'x64')).toBeNull();
    expect(resolveManualUpdate(sampleManifest, '0.3.0', 'win32', 'x64')).toBeNull();
    expect(resolveManualUpdate({ ...sampleManifest, version: '0.2.0-beta.1' }, '0.2.0', 'darwin', 'arm64')).toBeNull();
    expect(resolveManualUpdate({ ...sampleManifest, available: false }, '0.1.0', 'win32', 'x64')).toBeNull();
    expect(resolveManualUpdate({ ...sampleManifest, version: 'not-semver' }, '0.1.0', 'win32', 'x64')).toBeNull();
    expect(resolveManualUpdate(sampleManifest, 'bad-version', 'win32', 'x64')).toBeNull();
    expect(resolveManualUpdate(null, '0.1.0', 'win32', 'x64')).toBeNull();
  });

  it('falls back to /download/ when the platform entry is absent or points off-origin', () => {
    const withoutIntel = { available: true, version: '0.2.0', macArm64: sampleManifest.macArm64 };
    expect(resolveManualUpdate(withoutIntel, '0.1.0', 'darwin', 'x64')).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://openkino.app/download/',
    });

    expect(resolveManualUpdate(sampleManifest, '0.1.0', 'linux', 'x64')).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://openkino.app/download/',
    });

    const offOrigin = {
      available: true,
      version: '0.2.0',
      winX64: { fileName: 'OpenKino-0.2.0-win32-x64.zip', url: 'https://evil.example/payload.zip' },
    };
    expect(resolveManualUpdate(offOrigin, '0.1.0', 'win32', 'x64')).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://openkino.app/download/',
    });
  });

  it('respects a custom siteOrigin and normalizes trailing slashes', () => {
    expect(resolveManualUpdate(sampleManifest, '0.1.0', 'darwin', 'arm64', 'https://staging.openkino.app/')).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://staging.openkino.app/api/releases/download?file=OpenKino-0.2.0-arm64.dmg',
    });

    expect(
      resolveManualUpdate(
        { available: true, version: '0.2.0' },
        '0.1.0',
        'win32',
        'x64',
        'https://staging.openkino.app/',
      ),
    ).toEqual({
      version: '0.2.0',
      downloadUrl: 'https://staging.openkino.app/download/',
    });
  });
});

describe('isAllowedDownloadUrl', () => {
  it('allows https URLs on the OpenKino origin and rejects other origins or schemes', () => {
    expect(isAllowedDownloadUrl('https://openkino.app/api/releases/download?file=OpenKino-0.2.0-win32-x64.zip')).toBe(
      true,
    );
    expect(isAllowedDownloadUrl('https://openkino.app/download/')).toBe(true);
    expect(isAllowedDownloadUrl('http://openkino.app/download/')).toBe(false);
    expect(isAllowedDownloadUrl('https://openkino.app.evil.example/download/')).toBe(false);
    expect(isAllowedDownloadUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedDownloadUrl('not a url')).toBe(false);
  });
});
