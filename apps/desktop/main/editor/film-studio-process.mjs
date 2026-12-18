// The film editor's server (packages/film Studio) in a process of its own: an Electron utilityProcess in the desktop
// app, a Node child process in the headless npm runtime. Shaped after OpenFilm's apps/desktop studio-process.mjs,
// without its chat agent, account, self-advertising and update channels.
//
// Messages with the parent:
//   ← { type: 'start', key }                         the key the parent made; Studio keeps it in memory only
//   → { type: 'ready', origin, filmOrigin }          listening
//   → { type: 'failed', code, message }              could not start
//   → { type: 'open', url }                          Studio asks for a page to be shown in the browser
//   → { type: 'browser', state: 'ready' | 'failed', message? }   the headless shell pages draw in
//   ← { type: 'quit' }                               stop
//
// Environment: OPENKINO_FILM_DIR (the film package), OPENFILM_HOME (Studio's state), PLAYWRIGHT_BROWSERS_PATH.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Outbound fetch guard: Studio runs locally inside OpenKino and must never phone home to openfilm.dev or third-party CDNs.
const rawFetch = globalThis.fetch;
const allowedOrigin = process.env.OPENFILM_LIBRARY_URL ? new URL(process.env.OPENFILM_LIBRARY_URL).origin : null;
globalThis.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw);
  const local =
    url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1' || url.hostname === '[::1]';
  if (!local && url.origin !== allowedOrigin) {
    throw new Error(`Blocked outbound fetch in Film Studio: ${url.origin}${url.pathname}`);
  }
  return rawFetch(input, init);
};

const channel = process.parentPort
  ? {
      send: message => process.parentPort.postMessage(message),
      listen: fn => process.parentPort.on('message', event => fn(event.data)),
    }
  : {
      send: message => {
        if (process.connected) process.send(message);
      },
      listen: fn => process.on('message', fn),
    };

const filmDir = process.env.OPENKINO_FILM_DIR;
if (!filmDir) throw new Error('OPENKINO_FILM_DIR is not set');
const { startStudio } = await import(pathToFileURL(join(filmDir, 'studio', 'server', 'server.mjs')).href);
const { editProjectFilm } = await import(pathToFileURL(join(filmDir, 'studio', 'server', 'film.mjs')).href);
const { launch, stopLaunching, closeBrowsers } = await import(pathToFileURL(join(filmDir, 'src', 'host.mjs')).href);

/* Pages draw in Playwright's headless shell, shipped in PLAYWRIGHT_BROWSERS_PATH (Resources/film-browsers) */
async function browser() {
  try {
    await (await launch()).close();
    if (!exiting) channel.send({ type: 'browser', state: 'ready' });
  } catch (e) {
    if (!exiting) channel.send({ type: 'browser', state: 'failed', message: e?.message ?? String(e) });
  }
}

let starting;
let warming;
let exiting = false;

async function quit() {
  if (exiting) return;
  exiting = true;
  // Fence the private process before Studio drains pending poster work.
  // A browser probe can already be disconnected while its pipes are still open.
  const pending = stopLaunching();
  const studio = await starting?.catch(() => undefined);
  await Promise.allSettled([pending, warming, studio?.close()]);
  await closeBrowsers();
  // Let Node drain the remaining owned pipes instead of truncating exit events.
  if (process.connected) process.disconnect();
  process.parentPort?.close?.();
}

process.on('disconnect', () => {
  void quit();
});
if (process.parentPort)
  process.parentPort.on('close', () => {
    void quit();
  });

// Only the private parent channel can request native publication. Studio
// serializes it with UI writes, validates the ops and updates its edit history.
const publications = new Map();

async function pinnedEdit({ id, dir, base, ops }) {
  try {
    await editProjectFilm(dir, base, ops, {
      publish: text =>
        new Promise((resolve, reject) => {
          publications.set(id, ok => (ok ? resolve() : reject(new Error('Publication rejected'))));
          channel.send({ type: 'filmPublish', id, text });
        }),
    });
    channel.send({ type: 'filmEdited', id });
  } catch (error) {
    channel.send({ type: 'filmEdited', id, error: error.message, conflict: error.kind === 'conflict' });
  } finally {
    publications.delete(id);
  }
}

channel.listen(async message => {
  if (message?.type === 'filmPublished') return publications.get(message.id)?.(message.ok);
  if (exiting) return;
  if (message?.type === 'filmEdit') return pinnedEdit(message);
  if (message?.type === 'quit') return quit();
  if (message?.type !== 'start' || starting) return;
  try {
    starting = startStudio({
      key: message.key,
      port: 0,
      advertise: false,
      stays: true,
      openBrowser: url => channel.send({ type: 'open', url }),
    });
    const studio = await starting;
    if (exiting) return;
    channel.send({ type: 'ready', origin: studio.origin, filmOrigin: studio.filmOrigin });
  } catch (e) {
    if (exiting) return;
    channel.send({ type: 'failed', code: e?.code ?? null, message: e?.message ?? String(e) });
    process.exit(1);
  }
  warming = browser();
});
