import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactFeedbackText } from '../apps/desktop/main/app/feedback-bundle';
import { LocalCipher, type KeyProtector } from '../apps/desktop/main/app/local-cipher';
import { openDesktopLanguage } from '../apps/desktop/main/app/desktop-language';
import {
  clearTempCacheDirs,
  readStorageSummary,
  runDesktopDiagnostics,
} from '../apps/desktop/main/app/desktop-diagnostics';

describe('OpenKino security & English defaults', () => {
  it('redacts local home paths and credentials from diagnostic logs', () => {
    const sample = [
      'Opened /Users/alice/Movies/demo.mp4 and C:\\Users\\bob\\secret.txt',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef',
      'api_key=sk-proj-1234567890abcdef123456',
    ].join('\n');
    const redacted = redactFeedbackText(sample);
    expect(redacted).not.toContain('alice');
    expect(redacted).not.toContain('bob');
    expect(redacted).not.toContain('eyJhbGci');
    expect(redacted).not.toContain('sk-proj-');
    expect(redacted).toContain('~/Movies/demo.mp4');
    expect(redacted).toContain('%USERPROFILE%\\secret.txt');
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('[REDACTED]');
  });

  it('migrates legacy raw local.key transparently into OS-sealed format without losing secrets', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openkino-cipher-'));
    try {
      const keyFile = path.join(dir, 'local.key');
      const legacy = new LocalCipher(keyFile);
      const ciphertext = legacy.encryptString('top-secret-session');
      expect(fs.readFileSync(keyFile).length).toBe(32);

      const mockProtector: KeyProtector = {
        isEncryptionAvailable: () => true,
        encryptString: plain => Buffer.from(`SEALED:${plain}`, 'utf8'),
        decryptString: buf => buf.toString('utf8').replace(/^SEALED:/, ''),
      };
      const migrated = new LocalCipher(keyFile, mockProtector);
      expect(migrated.decryptString(ciphertext)).toBe('top-secret-session');
      expect(fs.readFileSync(keyFile).subarray(0, 4).toString('ascii')).toBe('OKK1');

      const reopened = new LocalCipher(keyFile, mockProtector);
      expect(reopened.decryptString(ciphertext)).toBe('top-secret-session');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defaults desktop locale to English even on Chinese system languages, and persists explicit switches', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openkino-locale-'));
    try {
      const published: string[] = [];
      const lang = await openDesktopLanguage(dir, ['zh-CN', 'zh-Hans'], state => published.push(state.locale));
      expect(lang.read().locale).toBe('en');

      await lang.command({ action: 'set', locale: 'zh-CN' });
      expect(lang.read().locale).toBe('zh-CN');
      expect(published).toEqual(['zh-CN']);

      const reloaded = await openDesktopLanguage(dir, ['en-US'], () => undefined);
      expect(reloaded.read().locale).toBe('zh-CN');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports storage bytes, clears temp cache directories, and preserves projects untouched', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openkino-storage-'));
    try {
      const projectsDir = path.join(dir, 'projects');
      const tempDir = path.join(dir, 'temp');
      const logsDir = path.join(dir, 'logs');
      fs.mkdirSync(projectsDir, { recursive: true });
      fs.mkdirSync(path.join(tempDir, 'nested'), { recursive: true });
      fs.mkdirSync(logsDir, { recursive: true });

      const projectFile = path.join(projectsDir, 'demo.json');
      const projectPayload = JSON.stringify({ id: 'demo', name: 'Keep Me' });
      fs.writeFileSync(projectFile, projectPayload, 'utf8');
      fs.writeFileSync(path.join(tempDir, 'nested', 'scratch.bin'), Buffer.alloc(1024, 1));
      fs.writeFileSync(path.join(logsDir, 'app.log'), Buffer.alloc(512, 2));

      const cacheDirs = [tempDir, logsDir, tempDir];
      const before = await readStorageSummary(dir, cacheDirs);
      expect(before.dataDir).toBe(dir);
      expect(before.dataBytes).toBe(Buffer.byteLength(projectPayload) + 1024 + 512);
      expect(before.cacheBytes).toBe(1536);
      expect(before.freeBytes).toBeGreaterThan(0);
      expect(before.totalBytes).toBeGreaterThanOrEqual(before.freeBytes);

      const cleared = await clearTempCacheDirs(dir, cacheDirs);
      expect(cleared.freedBytes).toBe(1536);
      expect(cleared.summary.cacheBytes).toBe(0);
      expect(cleared.summary.dataBytes).toBe(Buffer.byteLength(projectPayload));
      expect(fs.readFileSync(projectFile, 'utf8')).toBe(projectPayload);
      expect(fs.readdirSync(tempDir)).toEqual([]);
      expect(fs.readdirSync(logsDir)).toEqual([]);

      await clearTempCacheDirs(dir, [projectsDir, dir]);
      expect(fs.readFileSync(projectFile, 'utf8')).toBe(projectPayload);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs desktop diagnostics with healthy checks and redacts proxy URL credentials', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openkino-diag-'));
    try {
      const report = await runDesktopDiagnostics({
        dataDir: dir,
        checkFfmpeg: async () =>
          'ffmpeg version 7.1 Copyright (c) 2000-2024 the FFmpeg developers\nconfiguration: --enable-gpl',
        checkMcpBridge: async () => ({ ready: true, detail: 'MCP bridge ready' }),
        secureStorageAvailable: true,
        env: { HTTPS_PROXY: 'http://alice:super-secret-password@proxy.internal:8080' },
      });

      expect(Number.isFinite(Date.parse(report.checkedAt))).toBe(true);
      expect(report.checks.map(c => c.id)).toEqual([
        'dataDir',
        'diskSpace',
        'ffmpeg',
        'mcpBridge',
        'secureStorage',
        'networkProxy',
      ]);

      const byId = Object.fromEntries(report.checks.map(c => [c.id, c]));
      expect(byId.dataDir).toEqual({ id: 'dataDir', status: 'ok', detail: dir });
      expect(byId.ffmpeg.status).toBe('ok');
      expect(byId.ffmpeg.detail).toContain('ffmpeg version 7.1');
      expect(byId.ffmpeg.detail.length).toBeLessThanOrEqual(80);
      expect(byId.mcpBridge).toEqual({ id: 'mcpBridge', status: 'ok', detail: 'MCP bridge ready' });
      expect(byId.secureStorage).toEqual({ id: 'secureStorage', status: 'ok', detail: 'OS keychain active' });
      expect(byId.networkProxy).toEqual({ id: 'networkProxy', status: 'ok', detail: 'Proxy configured' });
      expect(JSON.stringify(report)).not.toContain('super-secret-password');
      expect(JSON.stringify(report)).not.toContain('alice');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
