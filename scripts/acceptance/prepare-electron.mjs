import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// The pinned installer checks its own cache, version and checksums. Only
// retry transport failures from its downloader, never builds or tests.
function transient(log) {
  if (!log.includes('FetchDownloader.download')) return false;
  return /^(?:TypeError: fetch failed|HTTPError: Response code (?:408|429|5\d\d)\b)/m.test(log);
}

export async function prepareElectron(run = spawnSync, wait = delay, report = console.warn) {
  const backoff = [5000, 15000];
  for (let attempt = 0; ; attempt++) {
    const result = run(process.execPath, ['--use-env-proxy', 'node_modules/electron/install.js'], {
      encoding: 'utf8',
      timeout: 180000,
      windowsHide: true,
    });
    if (result.error) throw result.error;
    if (result.status === 0) return;
    if (result.status !== 1 || attempt >= backoff.length || !transient(result.stderr)) {
      throw Error('Electron installation failed (' + (result.signal ?? result.status) + ')\n' + result.stderr);
    }
    report('Electron download failed on attempt ' + (attempt + 1) + '. Retrying in ' + backoff[attempt] / 1000 + 's.');
    await wait(backoff[attempt]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await prepareElectron();
