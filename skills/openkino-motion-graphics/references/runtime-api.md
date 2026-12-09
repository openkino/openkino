# Webpage runtime for animated graphics

A graphic is a canvas webpage node (`canvas_create_node` `kind:"html"`). Its `html` object:

- `source`: the whole page (HTML, CSS and inline scripts in one string). No CDN, no remote modules, no network: everything the page uses is inline or bound below.
- `assets`: `{alias: <project asset id>}`; the page reads each as `/assets/<alias>` (images, footage, font files, JSON data). Import local files first with `canvas_import_files` (`workFile: true` for fonts and data that should not clutter the canvas).
- `three: "0.182.0"`: loads the pinned offline Three.js at `/three.js`, exposing `THREE` (a plain script, include `<script src="/three.js"></script>`).
- `animation: {width, height, fps, durationSeconds}`: the render's viewport and length. Width and height are even, side ≤ 4096, ≤ 8,850,000 px, fps ≤ 60.

`render_webpage_video` opens the page in that fixed viewport and, for each frame, calls `window.renderFrame(seconds)` and captures the picture after it returns (or after its Promise settles). The result is a silent, opaque MP4 in the edit node's `assets/`. `capture_webpage_still` captures one PNG of the page at its initial viewport.

## The one rule: a frame is a function of t

For the same `t`, `renderFrame(t)` must draw the same complete picture, whatever was drawn before and in whatever order frames are requested.

- Read time from `t` only. Express delays, durations, easing, loops and exits in seconds; nothing depends on fps, so the same page renders at 24, 30 or 60 fps.
- Repaint everything each call; never accumulate (`x += v`). Anything with history (a trail, a physics run) is computed from `t` or precomputed once and looked up.
- Libraries that run their own clock are seeked from `t`: a paused GSAP timeline with `timeline.seek(t)` and explicit `fromTo` values, `animation.currentTime = t * 1000` for Web Animations, `renderer.render(scene, camera)` after setting the scene for `t`, `video.currentTime = …` awaiting `seeked`. Disable tickers, autoplay and `requestAnimationFrame` loops; seed randomness.
- Await fonts, images and data before the first frame: return a Promise from `renderFrame` that waits on a `ready` promise set up at load (for web fonts, `document.fonts.load('700 64px "Noto Sans SC"')` per face used, not only `document.fonts.ready`).
- A WebGL canvas: draw inside `renderFrame` and create the context with `preserveDrawingBuffer: true`, sized `innerWidth × devicePixelRatio`.

```html
<style>
  @font-face { font-family: "Title"; src: url(/assets/title-font); }
  html, body { margin: 0; width: 100%; height: 100%; background: #0b0b0b; overflow: hidden; }
  .card { position: absolute; left: 6%; bottom: 9%; font: 700 84px/1.1 "Title"; color: #fff; }
</style>
<div class="card"><div class="name"></div><div class="role"></div></div>
<script>
  const DEFAULTS = { name: "Lin Wei", role: "Founder", accent: "#a4ff24" };
  const card = document.querySelector(".card");
  card.querySelector(".name").textContent = DEFAULTS.name;
  card.querySelector(".role").textContent = DEFAULTS.role;
  const ready = document.fonts.load('700 84px "Title"');
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  window.renderFrame = async (t) => {
    await ready;
    const enter = ease(clamp((t - 0.2) / 0.5)), exit = clamp((3.6 - t) / 0.3);
    card.style.opacity = String(Math.min(enter, exit));
    card.style.transform = `translateY(${(1 - enter) * 40}px)`;
  };
</script>
```

## Fonts

The render has no font catalog to fetch from. Import each font file with `canvas_import_files`, bind it in `html.assets` and declare it with `@font-face`. Do not depend on machine fonts (`PingFang SC`, `Microsoft YaHei`, `Helvetica`, `system-ui`). Choose a family whose glyphs cover the real copy and look at the rendered letterforms on the export; naming a font is not evidence it rendered.

## Libraries

Only what is inline in `source`, bound in `assets` (a library file imported as a work file and loaded with `<script src="/assets/<alias>">`) or `three`. Availability of a library does not prove every upstream API works under a seeked clock; verify on the render.

## Editable values

All copy, brand colours, key numbers and toggles sit in one `DEFAULTS` object at the top of the script, and the drawing code reads them from there, with no `|| '…'` fallbacks in the drawing code. A new version of a graphic (another guest, another title) is a copy of the webpage node with only `DEFAULTS` changed.

## Diagnosis

For missing text or wrong geometry, look at the export frame and the values the page drew before blaming an API. Distinguish an observed rendering problem from a suspected cause. A render that fails names its cause in the tool error; fix the page and render again.
