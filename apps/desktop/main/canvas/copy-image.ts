import { promises as fs } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import type { MediaAsset } from '../../../../packages/shared/ipc/types';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';

/** Decode locally; only app-owned images may reach the system clipboard. */
export async function clipboardImagePng(
  asset: MediaAsset,
  directory: string,
  locale: DesktopLocale = 'zh-CN',
): Promise<Buffer> {
  if (asset.kind !== 'image') throw new Error(desktopMessage(locale, 'clipboard.imageType'));
  const [root, file] = await Promise.all([fs.realpath(directory), fs.realpath(asset.path)]);
  if (!file.startsWith(root + path.sep)) throw new Error(desktopMessage(locale, 'clipboard.imageOutsideAssets'));
  return sharp(file, { limitInputPixels: 100_000_000 }).rotate().png().toBuffer();
}

export class ClipboardImageNotCommitted extends Error {}
export type ClipboardImageReceipt = {
  clipboardWritten: true;
  clipboardContentsVerified: false;
  projectChanged: false;
  sourceAssetId: string;
  format: 'image/png';
  width: number;
  height: number;
  bytesWritten: number;
  sha256: string;
};

/** Shared UI/Agent boundary. Validate after decoding, immediately before write.
 * A rejected write may already have changed the clipboard: never label it safe
 * to replay. This receipt describes the submitted PNG, not later clipboard state.
 */
export async function copyImageToClipboard(
  asset: MediaAsset,
  directory: string,
  writePng: (png: Buffer) => Promise<void>,
  validate: () => void,
  locale: DesktopLocale,
): Promise<ClipboardImageReceipt> {
  let png: Buffer, width: number, height: number;
  try {
    png = await clipboardImagePng(asset, directory, locale);
    const metadata = await sharp(png).metadata();
    if (!metadata.width || !metadata.height)
      throw new Error(desktopMessage(locale, 'clipboard.imageDimensionsUnavailable'));
    width = metadata.width;
    height = metadata.height;
    validate();
  } catch (error) {
    throw new ClipboardImageNotCommitted(
      error instanceof Error ? error.message : desktopMessage(locale, 'clipboard.imagePreparationFailed'),
    );
  }
  await writePng(png);
  return {
    clipboardWritten: true,
    clipboardContentsVerified: false,
    projectChanged: false,
    sourceAssetId: asset.id,
    format: 'image/png',
    width,
    height,
    bytesWritten: png.length,
    sha256: createHash('sha256').update(png).digest('hex'),
  };
}
