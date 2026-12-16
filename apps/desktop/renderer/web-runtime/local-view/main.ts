// Entry of the local live view (electron/canvas-local-view.ts). share-canvas.js
// has already defined window.OpenKinoCanvas; this script feeds it the project's
// manifest and remounts with the current viewport whenever the project commits.
import type { ShareManifest } from "../../../../../packages/shared/domain/share-manifest";
import type { mountReadonlyCanvas } from "../../canvas/readonly-canvas/ReadonlyCanvas";

const { OpenKinoCanvas } = window as typeof window & { OpenKinoCanvas: { mount: typeof mountReadonlyCanvas } };
const base = location.pathname.replace(/\/$/, "");
const token = new URLSearchParams(location.search).get("t")!;
const withToken = (suffix: string) => `${base}/${suffix}?t=${encodeURIComponent(token)}`;
const root = document.getElementById("root")!;
let canvas: ReturnType<typeof mountReadonlyCanvas> | undefined;
// Until the viewer pans or zooms, every update fits all cards, so nodes an Agent adds off-screen come into view.
let followAll = true;
for (const type of ["pointerdown", "wheel"])
  root.addEventListener(
    type,
    () => {
      followAll = false;
    },
    { capture: true, passive: true },
  );

async function render() {
  const response = await fetch(withToken("manifest"), { cache: "no-store" });
  if (!response.ok) throw new Error(`manifest ${response.status}`);
  const manifest = (await response.json()) as ShareManifest;
  const viewport = followAll ? undefined : canvas?.getViewport();
  canvas?.destroy();
  canvas = OpenKinoCanvas.mount(root, {
    manifest: viewport ? { ...manifest, viewport } : manifest,
    assetUrl: hash => withToken(`a/${encodeURIComponent(hash)}`),
    fitOnMount: !viewport,
  });
}

let timer: number | undefined;
const events = new EventSource(withToken("events"));
events.onmessage = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void render(), 250);
};
void render();
