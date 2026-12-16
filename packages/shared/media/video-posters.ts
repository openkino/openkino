import { resolveMediaUrl } from './media-url';
/** Derived, local-only preview; never a generated project asset or provider URL. */
/** "cover": a card's picture, the most typical of the first second's frames, so a fade-in from black is not shown black. */
export type VideoPosterFrame = 'first' | 'last' | 'cover';
export const videoPosterURL = (assetId: string, frame: VideoPosterFrame = 'first'): string =>
  resolveMediaUrl(`studio-media://poster/${encodeURIComponent(assetId)}${frame === 'first' ? '' : `?frame=${frame}`}`);
