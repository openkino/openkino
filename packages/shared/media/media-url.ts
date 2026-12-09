declare global {
  var __OPENKINO_MEDIA_BASE__: string | undefined;
  var __OPENKINO_TOKEN__: string;
}

/** Resolve only at the media consumption boundary; persisted asset URLs stay native. */
export function resolveMediaUrl(url: string): string {
  const base = globalThis.__OPENKINO_MEDIA_BASE__;
  if (typeof base !== "string" || !url.startsWith("studio-media://")) return url;
  const [path, fragment] = url.slice("studio-media://".length).split("#");
  return `${base}${path}${path.includes("?") ? "&" : "?"}t=${encodeURIComponent(globalThis.__OPENKINO_TOKEN__)}${fragment === undefined ? "" : `#${fragment}`}`;
}
