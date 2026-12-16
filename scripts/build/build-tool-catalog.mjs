import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeBuildDefine } from './build-info.mjs';

/** `platform` is the target desktop platform: a Windows build cross-built on macOS lists no editor tools, as its app does. */
export async function buildToolCatalog(
  destination = path.resolve('dist-electron/tools.json'),
  platform = process.platform,
) {
  const compiled = await build({
    stdin: {
      contents: 'export { desktopControlTools } from "./apps/desktop/main/agent/desktop-control";',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: [
      'electron',
      'sharp',
      'draco3dgltf',
      '@anthropic-ai/claude-agent-sdk',
      'pdfjs-dist',
      '@napi-rs/canvas',
      'onnxruntime-web',
    ],
    define: {
      ...nativeBuildDefine(),
      __OPENKINO_DISTRIBUTION__: JSON.stringify(process.env.CANVAS_STUDIO_DISTRIBUTION === 'openkino'),
    },
  });
  const mod = { exports: {} };
  const require = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', 'process', compiled.outputFiles[0].text)(
    require,
    mod,
    mod.exports,
    Object.create(process, { platform: { value: platform } }),
  );
  // The same list a running app returns to an external (non-implicit) client.
  const catalog = {
    version: 1,
    tools: mod.exports.desktopControlTools({
      implicit: false,
      agentChats: true,
      desktopLanguage: true,
      openView: true,
    }),
  };
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, JSON.stringify(catalog));
  return catalog;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const destination = path.resolve(process.argv[2] ?? 'dist-electron/tools.json');
  const catalog = await buildToolCatalog(destination);
  console.log(JSON.stringify({ destination, toolCount: catalog.tools.length }));
}
