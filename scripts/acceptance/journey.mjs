import { requireIsolatedJob } from './desktop-session.mjs';
import { seed } from './journey-data.mjs';
// Drive the unmodified production executable. Only the child's loopback Node
// inspector (allocated by the OS) is used to install the external fixture.
import { spawn } from 'node:child_process';
import {
  closeSync,
  openSync,
  readFileSync,
  realpathSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { spec } from './desktop.mjs';
import { journeys } from './registry.mjs';
const host = fileURLToPath(new URL('journey-host.cjs', import.meta.url));

async function launch(app, profile, config) {
  const exec = join(app, 'Contents/MacOS/OpenKino'),
    entry = join(app, 'Contents/Resources/app/dist-electron/main.cjs');
  const line = readFileSync(entry, 'utf8')
    .split('\n')
    .findIndex(l => l.startsWith('var appMetadata = JSON.parse'));
  if (line < 0) throw Error('Unknown package layout');
  const log = openSync(join(config.dir, 'app.log'), 'w');
  const proc = spawn(
    exec,
    [
      '--inspect-brk=127.0.0.1:0',
      '--no-first-run',
      '--disable-background-networking',
      '--use-mock-keychain',
      '--force-device-scale-factor=' + spec.environment.dpr,
      '--user-data-dir=' + join(profile, 'electron'),
    ],
    {
      cwd: profile,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: profile,
        TMPDIR: profile,
        STUDIO_DATA_DIR: profile,
        OPENKINO_DESKTOP_DISABLE_AUTO_REGISTER: '1',
        JOURNEY: JSON.stringify(config),
      },
      stdio: ['ignore', log, 'pipe'],
    },
  );
  const finished = once(proc, 'exit');
  let socket, timer;
  const setup = async () => {
    const reader = createInterface({ input: proc.stderr });
    reader.on('line', s => writeFileSync(log, s + '\n'));
    const url = await new Promise(resolve =>
      reader.on('line', s => {
        const match = /^Debugger listening on (ws:\/\/127\.0\.0\.1:(\d+)\/[a-f0-9-]+)$/.exec(s);
        if (match && Number(match[2]) > 1024 && Number(match[2]) !== 5178) resolve(match[1]);
      }),
    );
    socket = new WebSocket(url);
    await once(socket, 'open');
    let id = 0,
      paused;
    const requests = new Map();
    socket.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.method === 'Debugger.paused') paused(m.params.callFrames[0]);
      if (m.id) {
        requests.get(m.id)?.(m);
        requests.delete(m.id);
      }
    };
    const next = () =>
      new Promise(r => {
        paused = r;
      });
    const call = (method, params = {}) =>
      new Promise((ok, fail) => {
        requests.set(++id, m => (m.error ? fail(Error(m.error.message)) : ok(m.result)));
        socket.send(JSON.stringify({ id, method, params }));
      });
    const inspect = async (frame, expression) => {
      const r = await call('Debugger.evaluateOnCallFrame', {
        callFrameId: frame.callFrameId,
        expression,
        returnByValue: true,
      });
      if (r.exceptionDetails || r.result?.value !== true) throw Error(JSON.stringify(r));
    };
    await call('Debugger.enable');
    let ready = next();
    await call('Runtime.runIfWaitingForDebugger');
    const first = await ready;
    await inspect(
      first,
      '__filename === ' + JSON.stringify(entry) + ' && require(' + JSON.stringify(host) + ').isolate()',
    );
    await call('Debugger.setBreakpoint', {
      location: { scriptId: first.location.scriptId, lineNumber: line, columnNumber: 0 },
    });
    ready = next();
    await call('Debugger.resume');
    const frame = await ready;
    await inspect(
      frame,
      'require(' +
        JSON.stringify(host) +
        ').install({PlatformService,AcpRuntime,probe:fn=>{localTextStatus=fn},store:()=>store,chats:()=>agentChatStore,windows:()=>windows})',
    );
    await call('Debugger.resume');
    socket.close();
    return finished;
  };
  try {
    const [code, signal] = await Promise.race([
      setup(),
      finished,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('journey timeout')), 120000);
      }),
    ]);
    if (code !== 0) throw Error('Packaged app failed ' + (signal ?? code));
  } finally {
    clearTimeout(timer);
    socket?.close();
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    await finished;
    closeSync(log);
  }
}

export async function journey(root, folder, item, app) {
  requireIsolatedJob();
  if (!app) throw Error('Missing production package');
  const profile = realpathSync(mkdtempSync(join(tmpdir(), 'kino-journey-')));
  mkdirSync(join(profile, 'electron'));
  try {
    const scenario = item.params.scenario;
    const ids = await seed(root, profile, scenario);
    const sessions = journeys[scenario];
    for (let i = 0; i < sessions; i++) {
      const dir = join(folder, 'boot' + i);
      mkdirSync(dir, { recursive: true });
      await launch(realpathSync(app), profile, { dir, root, scenario, i, ids });
    }
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [root, out, id] = process.argv.slice(2);
  await journey(
    resolve(root),
    resolve(out),
    spec.cases.find(c => c.id === id),
    process.env.PILOT_APP,
  );
}
