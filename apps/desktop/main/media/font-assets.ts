import { promises as fs } from 'node:fs';
import path from 'node:path';

export const FONT_MAX_BYTES = 32 * 1024 ** 2;
export const fontMimeTypes: Record<string, string> = {
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** Check the copied asset bytes, never trust a renamed extension or MIME hint.
 * Chromium's font sanitizer performs table/decompression validation at load. */
export function validateFont(bytes: Buffer, extension: string): string {
  extension = extension.toLowerCase();
  const mime = fontMimeTypes[extension.toLowerCase()];
  if (!mime || bytes.length < 12 || bytes.length > FONT_MAX_BYTES) throw Error('字体格式无效或超过 32 MiB');
  const signature = bytes.toString('latin1', 0, 4);
  const valid =
    extension === '.ttf'
      ? bytes.readUInt32BE(0) === 0x00010000 || signature === 'true'
      : extension === '.otf'
        ? signature === 'OTTO'
        : extension === '.woff'
          ? signature === 'wOFF' && bytes.length >= 44 && bytes.readUInt32BE(8) === bytes.length
          : signature === 'wOF2' && bytes.length >= 48 && bytes.readUInt32BE(8) === bytes.length;
  if (!valid) throw Error('字体文件签名与扩展名不匹配');
  if (extension === '.ttf' || extension === '.otf') {
    const tables = bytes.readUInt16BE(4);
    if (!tables || 12 + tables * 16 > bytes.length) throw Error('字体表目录无效');
    for (let i = 0; i < tables; i++) {
      const offset = bytes.readUInt32BE(12 + i * 16 + 8),
        length = bytes.readUInt32BE(12 + i * 16 + 12);
      if (offset + length > bytes.length) throw Error('字体表超出文件范围');
    }
  } else if (bytes.readUInt32BE(16) > FONT_MAX_BYTES) throw Error('字体解压尺寸超过 32 MiB');
  return mime;
}

export async function fontDataUrl(file: string): Promise<string> {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > FONT_MAX_BYTES) throw Error('字体文件无效或超过 32 MiB');
  const bytes = await fs.readFile(file);
  return `data:${validateFont(bytes, path.extname(file).toLowerCase())};base64,${bytes.toString('base64')}`;
}
