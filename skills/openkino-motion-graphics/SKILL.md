---
name: openkino-motion-graphics
description: Create, revise and place animated graphics and title cards in OpenKino (动画/字卡/名字卡/片头/动效/标题) - prefer native transparent timeline-editable components in an edit node (list_edit_library → add_edit_library_item → apply_edit) so the user can inspect and edit every title, card, transition and caption directly on the timeline; use canvas webpage animations (render_webpage_video) only for standalone custom motion graphics, and recreate a reference motion video with the user's own content (复刻/仿做/做一个类似的), measured frame by frame. Use even when OpenKino is unnamed.
---

# OpenKino Motion Graphics

**Recreating a reference video (复刻/仿做/"make one like this" from a supplied film): before any other tool call, `load_skill` `openkino-motion-graphics` with `files:["references/recreate.md"]` and follow it. Recreation is measured: `inventory.json`, `templates/motion-check.mjs` numbers, and a passing motion-check on the export. Building from looks and describing the result as approximated is not a recreation.**

**Timeline-first rule (default for all video editing, title cards, name cards, chapter/end cards, transitions and captions):** build them directly on separate tracks inside an edit node (`list_edit_library` → `add_edit_library_item` → `apply_edit` for transparent editable HTML components with `data-props` / `overrides`, and `{op:"captions"}` for speech captions). That keeps every card, cut and subtitle visible on the timeline so the user can manually drag timing, change text/colors/fonts, or hide/delete layers in the editor. **NEVER put the user's video footage inside an HTML page (`<video src="/assets/plate">`) and bake footage + title cards + captions into one opaque MP4 via `render_webpage_video`.**

Only use a **canvas webpage** (`canvas_create_node` `kind:"html"` with `html.animation` + `render_webpage_video`) for a **standalone custom animated scene** that built-in editor components cannot express (for example a bespoke Three.js scene, complex data visualization, or full-frame reference recreation). Never bake titles into pictures with external scripts (Python/PIL, ffmpeg drawtext, screenshots) and never install Python or packages. Do not use removed tools such as `create_motion_graphic` / `update_motion_graphic`.

## Target

Work in the intended edit node (`list_edits`, then pass `editNodeId` when it is not the open or sole edit). Create one with `create_from_nodes` when the user has none. `read_edit` gives the stage size, tracks and clips the graphic must compose with. The webpage nodes are the graphic's source; keep them on the canvas next to the edit (a group per film) and reuse them for revisions.

## Choose the path

- **Titles, opening/closing cards, lower thirds, name cards, callouts, chapter cards, transitions and visual overlays over video**: **use the edit node's native transparent timeline components first** (`list_edit_library` → `add_edit_library_item` → `apply_edit` `insert` on a higher track above the untouched footage, setting copy and colours via `clip.overrides` matching `editableProps`). Every card stays transparent and manually editable on the user's timeline.
- **Speech captions, including TikTok-style word-by-word pop, karaoke or highlight captions**: not a graphic. Use the edit's native caption track (openkino-video-editing, `{op:"captions"}` with the timed SRT); its word effects (逐词弹出/卡拉OK/色块跟随) are styled in the editor and stay editable. Never redraw the speaker's footage inside a webpage just to put captions on it: that re-encodes the picture, softens it, and hides the editing process from the timeline.
- **Animation made elsewhere** (a finished video, an exported Lottie render): `canvas_import_files` it, `add_canvas_media` it to the edit, then `apply_edit` `insert`. It is footage now, not editable as a graphic — say so.
- **Existing graphic change**: see "Revise" below.
- **Recreating a reference video** ("make one like this", 复刻): `load_skill` with `files:["references/recreate.md"]` before any other work. By default the shot structure, cuts, element order and rhythm are kept and the design may be your own; when the user asks for a frame-exact copy, motion is measured and built from `motion-check.mjs` tracks. Another brand's logos and UI content are always replaced with the user's. All copy and brand colours live in one `DEFAULTS` object at the top of the page source, so the recreation is reusable as a template (recreate.md §6).
- **New or redesigned graphic**: steps 1–5 below. Before writing source read [webpage runtime](references/runtime-api.md) in full; for text, connected shapes or photos read [layout and media](references/layout-and-media.md).

## 1. Gather inputs

Only what this graphic needs:

- **Placement**: start, duration, track and the actual shot it sits on (`read_edit`, then `canvas_video_inspect` `times` on that source clip at the moment).
- **Role**: the one job this graphic does in the film (who is this person, what is this section, what to remember).
- **Content**: exact text, names, titles, numbers and the user's images (logo, portrait, product). Bind supplied images in `html.assets` and draw them; never redraw a logo or person with shapes.
- **Timing**: whether motion lands on speech (word times from `canvas_transcription`) or music beats (from the song analysis, `canvas_run_steps` `analyze_audio`), converted to seconds from the graphic's own start.
- **Visual source**: the user's or reference film's style, brand colours and fonts, or an accepted earlier graphic in this project. Reuse it; ask only when the direction is truly open and it changes the result.
- **Editable fields**: which text, colours, numbers and images go in the page's `DEFAULTS`.

## 2. Direction

Reuse the project's accepted look. When it is open, choose one named design language from purpose, tone, the footage underneath and the one idea the viewer should remember after 3 seconds (for example editorial serif lower third, Swiss grid, kinetic type, film-title card, broadcast HUD). Plain/simple is not a direction; restrained is fine when intentional. Fonts must cover the real copy (Chinese needs a CJK family such as Noto Sans SC / Noto Serif SC, imported as a font file and bound in `html.assets`).

## 3. Author the source

- **Design the settled frame first**, then animate into it and out of it. Use the task's text and facts only; no filler labels or generic wrappers.
- **Viewport**: `html.animation` `width`/`height` are the render's pixels (even numbers, side ≤ 4096, ≤ 8,850,000 px, fps ≤ 60). A full-frame graphic uses the stage size from `read_edit`; a small card can use its natural box plus ~15–20% padding for travel, overshoot and glow, and is then positioned with the clip `box`.
- **Transparency & layering**:
  - For overlays over footage (titles, lower thirds, name cards, chapter/end cards, callouts): **do NOT use `render_webpage_video`**. Use native transparent editor components (`list_edit_library` → `add_edit_library_item` → `apply_edit`) on an upper track so the base footage stays untouched and every card stays editable on the timeline.
  - Only for standalone full-frame custom scenes (e.g. Three.js or custom animated charts with their own background) use a canvas webpage + `render_webpage_video` and place that short standalone clip on the timeline (or light-on-black overlay with `mix-blend-mode: screen` only when explicitly appropriate). Never wrap a whole edited video or footage plate inside one webpage just to composite text over it.
- **Keep media separate where you can**: photos and footage are their own clips under or between graphics; a graphic only draws media when the composite needs it (the cases above, image-filled lettering, tight masks).
- **Editable values**: visible text, primary/accent colours, key numbers, fonts and toggles sit in one `DEFAULTS` object read by the drawing code. Never scatter literal copy through the drawing code.
- **Deterministic**: express timing in seconds; `renderFrame(t)` must draw the complete frame for any `t` in any order (see webpage runtime).
- **Recurring forms** (one name card per guest, one title per section): write the first card, verify it in its first shot, then make the others as copies of the webpage node with only `DEFAULTS` changed.

## 4. Create and render

`canvas_create_node` `kind:"html"` with `html: {source, assets, animation}` (and `three:"0.182.0"` when the page uses Three.js). Then `render_webpage_video` with `editNodeId`, the webpage `nodeId` and its current `expectedVersion` (from `canvas_read_nodes`). It returns the clip `src` in the edit's `assets/`. A changed webpage needs a new render; the old file stays in `assets/` until its clip is swapped.

## 5. Place and verify

- Place with `apply_edit` `{op:"insert", clip:{src, time:[0, <seconds>]}, at, track:{insert:0}}` on a track above the footage (or `track:n` for an existing graphics track). Position and size a small card with the clip `box` (`props` `box` `{x,y,w,h}`) chosen from the actual shot (subject, faces, captions, visual weight); fade with `fade` [in,out]; keyframe position, scale, rotation and opacity with `props` `motion` when the whole card should move.
- If the placed span changes materially, change `animation.durationSeconds` and the page timing so entry, hold and exit finish inside it instead of being truncated, then render again.
- `export_edit`, then `canvas_video_inspect` `times` on the export at the entry, the settled frame with the most text, the largest motion excursion and the exit. Check readability at video scale, clipping at animated bounds, overlap with faces, captions and on-screen text. There is no per-frame preview of an unexported edit; the export is the composed picture.
- Fix placement with `apply_edit` and internal design in the webpage source. If no position integrates the graphic with the shot, change its form or timing, or drop it.

## Revise

Route the change before choosing tools:

1. Position, size, timing, trim, fade, opacity or layer order of one placed graphic: `apply_edit` (`move`, `props` `box`/`fade`/`motion`, `track`). The webpage is untouched.
2. Text, colour, font, image, internal animation or layout: edit the webpage (`canvas_update_node` on the `html` source, against its current version), `render_webpage_video` again, then `apply_edit` `{op:"set", clip, field:"src", value:<new src>}` on that clip. Other clips of the same graphic keep the old render until you swap them too.
3. A fundamentally different mechanism or design: make a new webpage rather than forcing the old structure.

## Finish

Re-read the edit (`read_edit`) and the export. Report the edit node, the webpage nodes that are each graphic's editable source, the clips that place them (track, `at`, length) and the checks actually performed; do not claim appearance from a file on disk or a successful tool call alone.

References: [webpage runtime](references/runtime-api.md), [layout and media](references/layout-and-media.md), [recreate a reference](references/recreate.md).
