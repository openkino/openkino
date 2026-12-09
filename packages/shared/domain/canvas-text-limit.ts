/** Largest canvas text body (UTF-8 bytes): import, paste, copy and every text check share this one limit.
 * Measured 2026-11-25: a 10 MB node lays out in ~0.7 s on first show and adds ~0.2 s to each project save. */
export const CANVAS_TEXT_MAX_BYTES = 10_000_000;
export const CANVAS_TEXT_MAX_LABEL = "10 MB";
