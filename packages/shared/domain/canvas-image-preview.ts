import { resolveMediaUrl } from "../media/media-url";
/** Local display derivative only. Editing, export and provider inputs use the original asset. */
export function canvasImagePreviewURL(id: string, edge: 512 | 1024) {
  return resolveMediaUrl(`studio-media://image-preview/${encodeURIComponent(id)}?edge=${edge}`);
}
