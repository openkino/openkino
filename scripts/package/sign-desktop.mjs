import { sign } from '@electron/osx-sign';
import { lstat, readdir, realpath, open } from 'node:fs/promises';
import path from 'node:path';
import { assertAppStopped } from '../build/assert-app-stopped.mjs';

const bundles = name => [
  '',
  `Contents/Frameworks/${name} Helper.app`,
  `Contents/Frameworks/${name} Helper (GPU).app`,
  `Contents/Frameworks/${name} Helper (Plugin).app`,
  `Contents/Frameworks/${name} Helper (Renderer).app`,
  'Contents/Frameworks/Electron Framework.framework',
  'Contents/Frameworks/Mantle.framework',
  'Contents/Frameworks/ReactiveObjC.framework',
  'Contents/Frameworks/Squirrel.framework',
];

export function desktopSigningConfig() {
  const identity = process.env.OPENKINO_SIGN_IDENTITY?.trim() || '-';
  const keychain = process.env.OPENKINO_SIGN_KEYCHAIN?.trim() || undefined;
  return { identity, identityValidation: identity !== '-', ...(keychain ? { keychain } : {}) };
}

export async function signDesktopApp(appPath) {
  const signing = desktopSigningConfig();
  const releaseSigning = process.env.OPENKINO_RELEASE_SIGNING === '1';
  if (releaseSigning && !signing.identityValidation) {
    throw new Error('Release signing requires OPENKINO_SIGN_IDENTITY to be set to a Developer ID identity');
  }
  const app = path.resolve(appPath);
  if (path.extname(app) !== '.app') throw new Error('Expected an App bundle');
  assertAppStopped(app);
  const root = await realpath(app);
  const inside = target => target === root || target.startsWith(root + path.sep);
  const allowlist = new Set(bundles(path.basename(app, '.app')).map(relative => path.join(app, relative)));
  const visionHelper = path.join(app, 'Contents/Resources/app/dist-electron/native/openkino-vision');
  if ((await lstat(visionHelper)).isFile() && inside(await realpath(visionHelper))) allowlist.add(visionHelper);
  else throw new Error('Native Vision helper is missing or escapes the App');
  const powerHelper = path.join(app, 'Contents/Resources/app/dist-electron/native/openkino-power');
  if ((await lstat(powerHelper)).isFile() && inside(await realpath(powerHelper))) allowlist.add(powerHelper);
  else throw new Error('Native power helper is missing or escapes the App');
  const nodeDirectory = path.join(app, 'Contents/Resources/node-runtime');
  await guardTree(nodeDirectory);
  for (const relative of await executableFiles(nodeDirectory)) allowlist.add(path.join(nodeDirectory, relative));

  async function guardTree(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.name.endsWith('.cstemp')) throw new Error(`Refusing to remove a pre-existing signing file: ${file}`);
      if (entry.isSymbolicLink()) {
        if (!inside(await realpath(file))) throw new Error(`Signing symlink escapes the App: ${file}`);
      } else if (entry.isDirectory()) {
        await guardTree(file);
      } else if (entry.isFile() && releaseSigning) {
        const handle = await open(file, 'r');
        try {
          const header = Buffer.alloc(4);
          const { bytesRead } = await handle.read(header, 0, 4, 0);
          if (
            bytesRead === 4 &&
            [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(
              header.readUInt32BE(0),
            )
          ) {
            allowlist.add(file);
          }
        } finally {
          await handle.close();
        }
      }
    }
  }

  await guardTree(app);

  const requested = new Set();
  await sign({
    app,
    platform: 'darwin',
    ...signing,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    strictVerify: true,
    ignore: file => !allowlist.has(path.resolve(file)),
    optionsForFile: file => {
      const target = path.resolve(file);
      if (!allowlist.has(target)) throw new Error(`Unexpected signing target: ${file}`);
      requested.add(target);
      return releaseSigning
        ? {
            hardenedRuntime: true,
            entitlements: [
              'com.apple.security.cs.allow-jit',
              'com.apple.security.cs.allow-unsigned-executable-memory',
              'com.apple.security.cs.disable-library-validation',
            ],
          }
        : { hardenedRuntime: false, entitlements: [], timestamp: 'none' };
    },
  });
  if (requested.size !== allowlist.size) {
    throw new Error('Signing did not include all desktop bundles and native helpers');
  }
}

async function executableFiles(directory) {
  const result = [];

  async function walk(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && (entry.name.endsWith('.node') || ((await lstat(file)).mode & 0o111) !== 0)) {
        result.push(path.relative(directory, file));
      }
    }
  }

  await walk(directory);
  return result;
}
