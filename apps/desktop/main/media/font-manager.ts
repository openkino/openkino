import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { validateFont } from './font-assets';
import {
  GOOGLE_FONT_CATALOG,
  fontSearchKey,
  listFontCatalog,
  type FontCatalogEntry,
  type FontEnsureRequest,
  type FontEnsureReceipt,
  type FontListRequest,
  type FontLicenseReceipt,
} from '../../../../packages/shared/media/font-catalog';

export interface BundledFontRegistration {
  family: string;
  aliases?: string[];
  faces: { filePath: string; weight?: number; style?: 'normal' | 'italic' }[];
  license: { kind: string; sourceUrl: string; filePath: string };
}
interface ManagerOptions {
  dataDir: string;
  bundledFonts?: BundledFontRegistration[];
  fetch?: typeof fetch;
}
interface StoredFace {
  file: string;
  hash: string;
  weight: number;
  style: 'normal' | 'italic';
  format: 'woff2' | 'truetype';
  unicodeRange?: string;
}
interface StoredReceipt {
  version: 1;
  receiptId: string;
  family: string;
  fetchedAt: string;
  faces: StoredFace[];
  license: { kind: string; sourceUrl: string; file: string; hash: string };
}
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const MAX_FONT_BYTES = 32 * 1024 * 1024;
const MAX_FAMILY_BYTES = 96 * 1024 * 1024;
const LICENSE_TYPES: Record<string, { kind: string; file: string }> = {
  OFL: { kind: 'OFL-1.1', file: 'OFL.txt' },
  APACHE2: { kind: 'Apache-2.0', file: 'LICENSE.txt' },
  UFL: { kind: 'Ubuntu-font-1.0', file: 'LICENCE.txt' },
};

/** Main-process only. The renderer receives locally backed data URLs, never remote CSS. */
export class FontManager {
  private readonly root: string;

  private readonly fetcher: typeof fetch;

  private readonly bundled: BundledFontRegistration[];

  private readonly pending = new Map<string, Promise<FontEnsureReceipt>>();

  private readonly cachedVariants = new Map<string, string>();

  constructor(options: ManagerOptions) {
    this.root = path.resolve(options.dataDir, 'fonts', 'google-v1');
    this.fetcher = options.fetch ?? fetch;
    this.bundled = options.bundledFonts ?? [];
    this.indexPersistedCache();
  }

  list(request: FontListRequest = {}) {
    const bundled: FontCatalogEntry[] = this.bundled.map(font => ({
      id: `bundled:${font.family}`,
      family: font.family,
      aliases: font.aliases ?? [],
      source: 'bundled',
      status: 'bundled',
    }));
    const names = new Set(bundled.map(font => fontSearchKey(font.family)));
    const cachedFamilies = new Set(this.cachedVariants.values());
    const google: FontCatalogEntry[] = GOOGLE_FONT_CATALOG.filter(font => !names.has(fontSearchKey(font.family))).map(
      font => ({ ...font, status: cachedFamilies.has(font.family) ? 'cached' : 'downloadable' }),
    );
    return listFontCatalog(request, [...bundled, ...google]);
  }

  search(query: string, limit = 100) {
    return this.list({ query, limit });
  }

  /** Scan only actual cache directories once. Listing never reads font binaries or scans 1803 family paths. */
  private indexPersistedCache() {
    let entries: string[];
    try {
      entries = readdirSync(this.root);
    } catch {
      return;
    }
    const families = new Set(GOOGLE_FONT_CATALOG.map(font => font.family));
    for (const key of entries) {
      if (!/^[a-f0-9]{64}$/.test(key)) continue;
      try {
        const directory = path.join(this.root, key);
        const manifestFile = path.join(directory, 'receipt.json');
        if (statSync(manifestFile).size > 1024 * 1024) continue;
        const receipt = JSON.parse(readFileSync(manifestFile, 'utf8')) as StoredReceipt;
        if (
          receipt.version !== 1 ||
          !families.has(receipt.family) ||
          !receipt.receiptId ||
          !Array.isArray(receipt.faces) ||
          !receipt.faces.length ||
          receipt.faces.length > 256 ||
          receipt.license?.file !== 'LICENSE.txt'
        )
          continue;
        if (!Object.values(LICENSE_TYPES).some(value => value.kind === receipt.license.kind)) continue;
        assertUrl(receipt.license.sourceUrl, 'metadata');
        const licenseStat = statSync(path.join(directory, 'LICENSE.txt'));
        if (!licenseStat.isFile() || licenseStat.size < 1 || licenseStat.size > 1024 * 1024) continue;
        if (
          !receipt.faces.every(face => {
            if (
              !/^[a-f0-9]{64}\.(ttf|woff2)$/.test(face.file) ||
              key !== sha(`${receipt.family}:${face.weight}:${face.style}`)
            )
              return false;
            const stat = statSync(path.join(directory, face.file));
            return stat.isFile() && stat.size >= 12 && stat.size <= MAX_FONT_BYTES;
          })
        )
          continue;
        this.cachedVariants.set(key, receipt.family);
      } catch {
        /* Partial, missing, or malformed receipts are not advertised as cached. */
      }
    }
  }

  async ensure(request: FontEnsureRequest): Promise<FontEnsureReceipt> {
    if (!request || typeof request.family !== 'string' || request.family.length > 200) throw new Error('字体名称无效');
    const bundled = this.bundled.find(font =>
      [`bundled:${font.family}`, font.family, ...(font.aliases ?? [])].some(
        name => fontSearchKey(name) === fontSearchKey(request.family),
      ),
    );
    // Resolve against the complete catalog, independently of list pagination.
    const match = bundled
      ? { family: bundled.family, source: 'bundled' as const }
      : GOOGLE_FONT_CATALOG.find(font =>
          [font.id, font.family, ...font.aliases].some(name => fontSearchKey(name) === fontSearchKey(request.family)),
        );
    if (!match) throw new Error(`字体不在目录中：${request.family}`);
    const weight = request.weight ?? bundled?.faces[0]?.weight ?? 400;
    const style = request.style ?? bundled?.faces.find(face => (face.weight ?? 400) === weight)?.style ?? 'normal';
    if (!Number.isInteger(weight) || weight < 100 || weight > 900 || !['normal', 'italic'].includes(style))
      throw new Error('字体字重或样式无效');
    const key = sha(`${match.family}:${weight}:${style}`);
    const existing = this.pending.get(key);
    if (existing) return existing;
    const work =
      match.source === 'bundled'
        ? this.ensureBundled(match.family, weight, style)
        : this.ensureGoogle(key, match.family, weight, style);
    this.pending.set(key, work);
    try {
      return await work;
    } finally {
      this.pending.delete(key);
    }
  }

  private async ensureBundled(family: string, weight: number, style: 'normal' | 'italic'): Promise<FontEnsureReceipt> {
    const registration = this.bundled.find(font => font.family === family)!;
    const matches = registration.faces.filter(
      face => (face.weight ?? 400) === weight && (face.style ?? 'normal') === style,
    );
    if (!matches.length) throw new Error(`内置字体未打包所需样式：${family} ${weight} ${style}`);
    const text = await readFile(registration.license.filePath, 'utf8');
    if (!text.trim() || text.length > 1024 * 1024) throw new Error('内置字体许可无效');
    const faces = await Promise.all(
      matches.map(async face => {
        const bytes = await readFile(face.filePath);
        const format = fontFormat(bytes);
        return { family, weight, style, format, filePath: face.filePath, url: fontDataUrl(bytes, format) };
      }),
    );
    return {
      receiptId: `bundled:${sha(`${family}:${weight}:${style}`)}`,
      family,
      source: 'bundled',
      cacheHit: true,
      persisted: true,
      fetchedAt: new Date().toISOString(),
      faces,
      license: { ...registration.license, text },
    };
  }

  private async ensureGoogle(
    key: string,
    family: string,
    weight: number,
    style: 'normal' | 'italic',
  ): Promise<FontEnsureReceipt> {
    const directory = path.join(this.root, key);
    try {
      const cached = await this.readReceipt(directory, family, weight, style);
      this.cachedVariants.set(key, family);
      return cached;
    } catch {
      this.cachedVariants.delete(key); /* Incomplete/corrupt cache is rebuilt only on explicit ensure. */
    }
    const url = new URL('https://fonts.googleapis.com/css2');
    url.searchParams.set('family', `${family}:ital,wght@${style === 'italic' ? 1 : 0},${weight}`);
    url.searchParams.set('display', 'swap');
    // A non-browser UA requests complete TTFs, usable by both FontFace and native Pango.
    const css = (await this.download(url.href, 'css', 1024 * 1024)).toString('utf8');
    const parsed = parseGoogleFontCss(css, family, weight, style);
    const license = await this.fetchLicense(family);
    let total = 0;
    const faces: StoredFace[] = [];
    const blobs: { file: string; bytes: Buffer }[] = [];
    for (const face of parsed) {
      const bytes = await this.download(face.url, 'font', MAX_FONT_BYTES);
      total += bytes.length;
      if (total > MAX_FAMILY_BYTES) throw new Error('字体下载总大小超出限制');
      const format = fontFormat(bytes);
      const hash = sha(bytes);
      const file = `${hash}.${format === 'woff2' ? 'woff2' : 'ttf'}`;
      faces.push({
        file,
        hash,
        weight,
        style,
        format,
        ...(face.unicodeRange ? { unicodeRange: face.unicodeRange } : {}),
      });
      blobs.push({ file, bytes });
    }
    await mkdir(directory, { recursive: true });
    for (const blob of blobs) await atomicWrite(path.join(directory, blob.file), blob.bytes);
    await atomicWrite(path.join(directory, 'LICENSE.txt'), license.text);
    const receipt: StoredReceipt = {
      version: 1,
      receiptId: randomUUID(),
      family,
      fetchedAt: new Date().toISOString(),
      faces,
      license: { kind: license.kind, sourceUrl: license.sourceUrl, file: 'LICENSE.txt', hash: sha(license.text) },
    };
    // Publish the manifest last. No successful receipt can refer to partial downloads.
    await atomicWrite(path.join(directory, 'receipt.json'), JSON.stringify(receipt));
    const verified = await this.readReceipt(directory, family, weight, style);
    this.cachedVariants.set(key, family);
    return { ...verified, cacheHit: false };
  }

  private async readReceipt(
    directory: string,
    family: string,
    weight: number,
    style: 'normal' | 'italic',
  ): Promise<FontEnsureReceipt> {
    const manifest = await readFile(path.join(directory, 'receipt.json'));
    if (manifest.length > 1024 * 1024) throw new Error('字体缓存清单过大');
    const receipt = JSON.parse(manifest.toString('utf8')) as StoredReceipt;
    if (
      receipt.version !== 1 ||
      receipt.family !== family ||
      !receipt.receiptId ||
      !Number.isFinite(Date.parse(receipt.fetchedAt)) ||
      !Array.isArray(receipt.faces) ||
      !receipt.faces.length ||
      receipt.faces.length > 256
    )
      throw new Error('字体缓存清单无效');
    if (
      receipt.license?.file !== 'LICENSE.txt' ||
      !Object.values(LICENSE_TYPES).some(value => value.kind === receipt.license.kind)
    )
      throw new Error('字体缓存许可无效');
    assertUrl(receipt.license.sourceUrl, 'metadata');
    const text = await readFile(path.join(directory, 'LICENSE.txt'), 'utf8');
    if (!text.trim() || text.length > 1024 * 1024 || sha(text) !== receipt.license.hash)
      throw new Error('字体许可校验失败');
    let total = 0;
    const faces = [];
    for (const face of receipt.faces) {
      if (
        !/^[a-f0-9]{64}\.(ttf|woff2)$/.test(face.file) ||
        face.weight !== weight ||
        face.style !== style ||
        !['woff2', 'truetype'].includes(face.format) ||
        (face.unicodeRange !== undefined && !/^[Uu+0-9A-Fa-f?,\s-]+$/.test(face.unicodeRange))
      )
        throw new Error('字体缓存路径或样式无效');
      const filePath = path.join(directory, face.file);
      const bytes = await readFile(filePath);
      total += bytes.length;
      if (total > MAX_FAMILY_BYTES || sha(bytes) !== face.hash || fontFormat(bytes) !== face.format)
        throw new Error('字体缓存校验失败');
      faces.push({
        family,
        weight,
        style,
        format: face.format,
        filePath,
        url: fontDataUrl(bytes, face.format),
        ...(face.unicodeRange ? { unicodeRange: face.unicodeRange } : {}),
      });
    }
    const license: FontLicenseReceipt = {
      kind: receipt.license.kind,
      sourceUrl: receipt.license.sourceUrl,
      filePath: path.join(directory, 'LICENSE.txt'),
      text,
    };
    return {
      receiptId: receipt.receiptId,
      family,
      source: 'google',
      cacheHit: true,
      persisted: true,
      fetchedAt: receipt.fetchedAt,
      faces,
      license,
    };
  }

  private async fetchLicense(family: string) {
    const slug = family.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const directory of ['ofl', 'apache', 'ufl', 'cc-by-sa']) {
      const base = `https://raw.githubusercontent.com/google/fonts/main/${directory}/${slug}/`;
      let metadata: string;
      try {
        metadata = (await this.download(`${base}METADATA.pb`, 'metadata', 1024 * 1024)).toString('utf8');
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) continue;
        throw error;
      }
      if (!metadata.includes(`name: "${family}"`)) throw new Error('字体官方元数据名称不匹配');
      const identifier = metadata.match(/^license:\s*"([^"]+)"/m)?.[1] ?? '';
      const license = LICENSE_TYPES[identifier];
      if (!license) throw new Error(`字体许可需要单独审核：${identifier || '未知'}`);
      const sourceUrl = `${base}${license.file}`;
      const text = (await this.download(sourceUrl, 'metadata', 1024 * 1024)).toString('utf8');
      if (!text.trim()) throw new Error('字体许可文本为空');
      return { kind: license.kind, sourceUrl, text };
    }
    throw new Error(`找不到字体官方许可元数据：${family}`);
  }

  private async download(input: string, kind: 'css' | 'font' | 'metadata', maxBytes: number): Promise<Buffer> {
    let url = input;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 30_000);
    try {
      for (let redirects = 0; redirects <= 3; redirects++) {
        assertUrl(url, kind);
        const response = await this.fetcher(url, {
          redirect: 'manual',
          signal: abort.signal,
          headers: { 'User-Agent': 'OpenKino/1.0', Accept: kind === 'css' ? 'text/css' : '*/*' },
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          const location = response.headers.get('location');
          if (!location || redirects === 3) throw new Error('字体下载重定向过多或无效');
          url = new URL(location, url).href;
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          throw new HttpError(response.status);
        }
        if (Number(response.headers.get('content-length')) > maxBytes) {
          await response.body?.cancel();
          throw new Error('字体响应大小超出限制');
        }
        if (!response.body) throw new Error('字体响应为空');
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) throw new Error('字体响应大小超出限制');
            chunks.push(value);
          }
        } finally {
          await reader.cancel();
        }
        return Buffer.concat(chunks);
      }
      throw new Error('字体下载重定向无效');
    } finally {
      clearTimeout(timeout);
    }
  }
}
class HttpError extends Error {
  constructor(readonly status: number) {
    super(`字体下载失败：HTTP ${status}`);
  }
}

function assertUrl(input: string, kind: 'css' | 'font' | 'metadata') {
  const url = new URL(input);
  const host =
    kind === 'css' ? 'fonts.googleapis.com' : kind === 'font' ? 'fonts.gstatic.com' : 'raw.githubusercontent.com';
  if (
    url.protocol !== 'https:' ||
    url.hostname !== host ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443') ||
    url.hash ||
    (kind === 'metadata' && !url.pathname.startsWith('/google/fonts/main/')) ||
    (kind === 'font' && !/^\/s\/[a-z0-9/_.-]+\.(woff2|ttf)$/i.test(url.pathname))
  )
    throw new Error('字体下载地址不在官方白名单中');
}

function fontFormat(bytes: Buffer): 'woff2' | 'truetype' {
  if (bytes.length < 12 || bytes.length > MAX_FONT_BYTES) throw new Error('字体文件大小无效');
  if (bytes.toString('ascii', 0, 4) === 'wOF2') {
    validateFont(bytes, '.woff2');
    return 'woff2';
  }
  if (bytes.readUInt32BE(0) === 0x00010000 || bytes.toString('ascii', 0, 4) === 'true') {
    validateFont(bytes, '.ttf');
    return 'truetype';
  }
  throw new Error('字体文件格式无效（仅接受 TTF / WOFF2）');
}

function fontDataUrl(bytes: Buffer, format: 'woff2' | 'truetype') {
  return `data:font/${format === 'woff2' ? 'woff2' : 'ttf'};base64,${bytes.toString('base64')}`;
}

async function atomicWrite(file: string, data: string | Buffer) {
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, data, { mode: 0o600 });
  await rename(temp, file);
}

export function parseGoogleFontCss(css: string, family: string, weight: number, style: 'normal' | 'italic') {
  const blocks = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)];
  if (!blocks.length || blocks.length > 256) throw new Error('Google 字体 CSS 无有效字型');
  return blocks.map(block => {
    const properties = new Map(
      [...block[1].matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]),
    );
    if (
      properties.get('font-family')?.replace(/^['"]|['"]$/g, '') !== family ||
      properties.get('font-style') !== style ||
      properties.get('font-weight') !== String(weight)
    )
      throw new Error('Google 字体 CSS 样式不匹配');
    const url = properties.get('src')?.match(/url\(\s*['"]?([^\s)'";]+)['"]?\s*\)/)?.[1];
    if (!url) throw new Error('Google 字体 CSS 缺少下载地址');
    assertUrl(url, 'font');
    const unicodeRange = properties.get('unicode-range');
    if (unicodeRange && !/^[Uu+0-9A-Fa-f?,\s-]+$/.test(unicodeRange)) throw new Error('Google 字体字符范围无效');
    return { url, unicodeRange };
  });
}
