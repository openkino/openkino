import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import yauzl from "yauzl";
import { files, licenses, validateUpscaleRuntime } from "./image-upscale-runtime.mjs";
const root = path.resolve("release/image-upscale"),
  sha = b => createHash("sha256").update(b).digest("hex");
if (
  await fs.lstat(root).then(
    () => true,
    () => false,
  )
) {
  await validateUpscaleRuntime(root);
  console.log("Pinned image upscale runtime already prepared");
  process.exit(0);
}
await fs.mkdir(path.dirname(root), {
  recursive: true,
});
const temporary = await fs.mkdtemp(path.resolve("release/.image-upscale-"));
try {
  const option = process.argv.indexOf("--archive"),
    url = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-macos.zip";
  let archive;
  if (option >= 0) archive = await fs.readFile(path.resolve(process.argv[option + 1]));
  else {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(60000),
    });
    assert.equal(r.status, 200);
    const chunks = [];
    let size = 0;
    for await (const chunk of r.body) {
      size += chunk.length;
      assert.ok(size <= 60 * 1024 * 1024);
      chunks.push(chunk);
    }
    archive = Buffer.concat(chunks);
  }
  assert.equal(sha(archive), "e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a");
  await new Promise((resolve, reject) =>
    yauzl.fromBuffer(
      archive,
      {
        lazyEntries: true,
      },
      (error, zip) => {
        if (error) return reject(error);
        let total = 0,
          count = 0;
        zip.on("error", reject);
        zip.on("end", resolve);
        zip.on("entry", entry => {
          void (async () => {
            assert.ok(++count <= 32);
            assert.ok(
              !entry.fileName.startsWith("/") &&
                !entry.fileName.includes("\\") &&
                !entry.fileName.split("/").includes(".."),
            );
            assert.notEqual((entry.externalFileAttributes >>> 16) & 0o170000, 0o120000);
            total += entry.uncompressedSize;
            assert.ok(total < 150 * 1024 * 1024);
            if (!(entry.fileName in files)) {
              zip.readEntry();
              return;
            }
            const data = await new Promise((res, rej) =>
              zip.openReadStream(entry, (e, stream) => {
                if (e) return rej(e);
                const chunks = [];
                let size = 0;
                stream.on("data", b => {
                  size += b.length;
                  if (size > 40 * 1024 * 1024) stream.destroy(Error("Archive entry exceeds budget"));
                  else chunks.push(b);
                });
                stream.on("error", rej);
                stream.on("end", () => res(Buffer.concat(chunks)));
              }),
            );
            assert.equal(sha(data), files[entry.fileName]);
            const file = path.join(temporary, entry.fileName);
            await fs.mkdir(path.dirname(file), {
              recursive: true,
            });
            await fs.writeFile(file, data, {
              flag: "wx",
              mode: entry.fileName === "realesrgan-ncnn-vulkan" ? 0o755 : 0o644,
            });
            zip.readEntry();
          })().catch(e => {
            zip.close();
            reject(e);
          });
        });
        zip.readEntry();
      },
    ),
  );
  await fs.mkdir(path.join(temporary, "licenses"));
  for (const [name, url, hash] of licenses) {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(r.status, 200);
    const bytes = Buffer.from(await r.arrayBuffer());
    assert.equal(sha(bytes), hash);
    await fs.writeFile(path.join(temporary, "licenses", name + ".txt"), bytes, {
      flag: "wx",
    });
  }
  const verified = await validateUpscaleRuntime(temporary);
  await fs.writeFile(
    path.join(temporary, "manifest.json"),
    JSON.stringify(
      {
        version: 1,
        source: url,
        archiveSHA256: sha(archive),
        files: verified,
        licenses: licenses.map(([name, url, sha256]) => ({
          name,
          url,
          sha256,
        })),
      },
      null,
      2,
    ),
  );
  await fs.rename(temporary, root);
  console.log("Prepared pinned offline image upscale runtime with license notices");
} catch (e) {
  await fs.rm(temporary, {
    recursive: true,
    force: true,
  });
  throw e;
}
