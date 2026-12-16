import { constants, promises as fs, type BigIntStats } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { MediaAsset } from '../../../../packages/shared/ipc/types';

const signature = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
const headers = {
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
  'X-Content-Type-Options': 'nosniff',
};

class UnsupportedPreview extends Error {
  constructor() {
    super('Unsupported preview format');
  }
}

/** Bounded local derivatives: two decoders, 256 queued requests, 64 MiB LRU.
 * No renderer paths, originals changed, disk cache, or network requests.
 */
export class CanvasImagePreviews {
  private cache = new Map<string, Buffer>();

  private jobs = new Map<string, { promise: Promise<Buffer>; consumers: Set<AbortSignal> }>();

  private queue: (() => void)[] = [];

  private active = 0;

  private bytes = 0;

  constructor(private root: string) {}

  stats() {
    return { active: this.active, queued: this.queue.length, cached: this.cache.size, bytes: this.bytes };
  }

  private async source(asset: MediaAsset) {
    if (asset.kind !== 'image') throw Error('Not an image');
    const root = await fs.realpath(this.root),
      file = await fs.realpath(asset.path);
    if (!file.startsWith(root + path.sep)) throw Error('Outside asset directory');
    const stat = await fs.stat(file, { bigint: true });
    if (!stat.isFile() || stat.size <= 0 || stat.size > 128n * 1024n * 1024n) throw Error('Invalid source size');
    return { file, signature: signature(stat) };
  }

  async preview(asset: MediaAsset, edge: 512 | 1024, signal: AbortSignal): Promise<Buffer> {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const source = await this.source(asset);
    const key = JSON.stringify([source.file, source.signature, edge]);
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }
    const existing = this.jobs.get(key);
    if (existing) {
      existing.consumers.add(signal);
      return existing.promise;
    }
    if (this.queue.length >= 256) throw Error('Preview queue full');
    const consumers = new Set([signal]);
    const job = (async () => {
      if (this.active >= 2) await new Promise<void>(resolve => this.queue.push(resolve));
      else this.active++;
      try {
        // One hidden card must not cancel a derivative still needed by another.
        if ([...consumers].every(consumer => consumer.aborted)) throw new DOMException('Cancelled', 'AbortError');
        const file = await fs.open(source.file, constants.O_RDONLY | constants.O_NOFOLLOW);
        let input: Buffer;
        try {
          if (signature(await file.stat({ bigint: true })) !== source.signature) throw Error('Source changed');
          input = await file.readFile();
          if (signature(await file.stat({ bigint: true })) !== source.signature) throw Error('Source changed');
        } finally {
          await file.close();
        }
        const decoder = sharp(input, { limitInputPixels: 100_000_000, animated: false });
        const metadata = await decoder.metadata();
        // Preserve animation/vector behavior via the original-source fallback.
        if (
          !metadata.format ||
          !['jpeg', 'png', 'webp', 'avif', 'heif', 'tiff'].includes(metadata.format) ||
          (metadata.pages ?? 1) > 1
        )
          throw new UnsupportedPreview();
        const bytes = await decoder
          .rotate()
          .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 88, effort: 2 })
          .toBuffer();
        if ((await this.source(asset)).signature !== source.signature) throw Error('Source changed');
        this.cache.set(key, bytes);
        this.bytes += bytes.length;
        while (this.bytes > 64 * 1024 * 1024 || this.cache.size > 512) {
          const oldest = this.cache.keys().next().value!;
          this.bytes -= this.cache.get(oldest)!.length;
          this.cache.delete(oldest);
        }
        return bytes;
      } finally {
        const next = this.queue.shift();
        if (next) next();
        else this.active--;
      }
    })();
    this.jobs.set(key, { promise: job, consumers });
    try {
      return await job;
    } finally {
      this.jobs.delete(key);
    }
  }

  async response(resolve: (id: string) => MediaAsset | undefined, request: Request) {
    try {
      const url = new URL(request.url);
      if (
        url.protocol !== 'studio-media:' ||
        url.hostname !== 'image-preview' ||
        url.username ||
        url.password ||
        url.port
      )
        return new Response(null, { status: 404, headers });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers });
      const edge = Number(url.searchParams.get('edge'));
      if (edge !== 512 && edge !== 1024) return new Response(null, { status: 400, headers });
      const id = decodeURIComponent(url.pathname.slice(1));
      const asset = resolve(id);
      if (!asset) return new Response(null, { status: 404, headers });
      const bytes = await this.preview(asset, edge, request.signal);
      if (resolve(id)?.path !== asset.path) return new Response(null, { status: 404, headers });
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), {
        headers: { ...headers, 'Content-Type': 'image/webp', 'Content-Length': String(bytes.length) },
      });
    } catch (error) {
      // Unsupported formats and cancelled cards fall back to the original by design; anything else is a bug to see.
      if (error instanceof UnsupportedPreview || (error instanceof DOMException && error.name === 'AbortError'))
        return new Response(null, { status: 404, headers });
      console.error('[canvas-image-preview]', request.url, error);
      return new Response(String(error instanceof Error ? error.message : error), { status: 500, headers });
    }
  }
}
