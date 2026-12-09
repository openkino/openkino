# Recreate a reference video as editable graphics

Use this when the user gives a reference film (a launch teaser, an interface or text animation, a logo sting) and wants one "like this" with their own content. The result is an edit node whose cards, titles, dialogs and logos come from canvas webpages (openkino-motion-graphics) rendered into the edit, so every word, colour and timing stays editable at the source. Generated or supplied footage the graphics do not draw themselves are ordinary clips.

**Two levels.** By default a recreation keeps the reference's shot structure, cuts, element order, entrances and rhythm, and the design of cards, nodes and type may be your own (only the visual language is borrowed). When the user asks for a frame-exact copy ("逐帧", "frame by frame", "exact positions"), every row's motion comes from measurement: inventory → `motion-check.mjs --emit tracks.js` → a webpage that moves every row by those tracks, as below. For the default level use §1 steps 1, 4, 5 and 6 (cut list, element order, rhythm and sound events) and skip the inventory and motion check.

Every past miss came from describing motion in words ("the dialog zooms in") and then animating the words. Motion is measured, written down as numbers, animated from the numbers, and the render is measured again with the same numbers.

## Tools

- `canvas_import_files` the reference, `canvas_video_overview` once, `canvas_video_inspect mode=cuts` for exact cut frames, `canvas_video_inspect times=[…]` (≤4 per call) to look at frames.
- `templates/measure.mjs` (this Skill's resource) for numbers: `"$OPENKINO_NODE" templates/measure.mjs (path inside this Skill) <video> …` with ffmpeg from `$OPENKINO_MEDIA_BIN` (`canvas_platform action=media_runtime`). It needs nothing else installed. Modes:
  - `--boxes "dialog=x,y,w,h;icon=x,y,w,h" --from <s> --to <s> [--baseline <frame>]` – frame each element appears (50 %) and settles (95 %).
  - `--extent --crop x,y,w,h --thr N --polarity light|dark --from <s> --to <s> --step 1` – per-frame size and position of one element inside a crop: pops, grows, drifts, overshoot, wipes.
  - `--frames a,b,c --crop … --polarity …` – one subject's box on exact frames.
- `templates/inventory-check.mjs` for the inventory: `"$OPENKINO_NODE" templates/inventory-check.mjs <export> --inventory inventory.json --out inventory-report.json` crops each row's box on the reference frame and on the same moment of the export and reports `ok`, `MISSING` (edges or colour gone) or `UNMEASURED` (box over half the frame). Exit code 1 while any row is not `ok`.
- `templates/motion-check.mjs` for timing and paths: `"$OPENKINO_NODE" templates/motion-check.mjs [export] --inventory inventory.json --out motion.json`. Per row: `half` (half in), `settle`, `holdEnd`, the settled box, `visible fA-fB` (frames the element is on screen as this shape) and `path`: offsets in reference pixels from its position on the row's frame, listed at every frame where the per-frame step changes. With an export it reports each row whose frames differ by more than 1 or whose box or path differs by more than 2 px, and exits 1 while any row is off.
- The export for your own frames (`canvas_video_inspect` on it); `canvas_view action=video_compare` with the reference for playback review.

## 1. Read the reference into SPEC.md

**Order:** inventory → `motion-check.mjs --emit tracks.js` (measure) → the webpage that draws every row from the tracks → render, place, export → the same checks on the export. If `inventory.json` changes, emit the tracks again and update the page.

Run the templates in a shell with the bundled runtime: stage the reference and every export with `canvas_stage_assets` to get file paths, and keep `SPEC.md`, `inventory.json` and `tracks.js` in a persistent workspace folder for the project.

Keep a `SPEC.md` in the project workspace folder (persistent, never a temp directory). Work in the reference's own frame numbers and fps; convert to seconds only when writing the page's timing.

1. **Shots.** One row per shot from the cut list: first/last frame, what world it is in, what the subject is.
2. **Elements.** For every element (card, title, dialog, icon, cursor, chart bar, and the decorative ones: hands and illustrations, lines and node graphs, glows, speed lines, label pills): the frame it appears, its settled box as fractions of width/height, its rotation, and its z-order relative to the others. Element order and counts follow the reference. Every line of on-screen text is its own row (headlines, chips, counters, labels), including text that holds for only part of a shot. A shot longer than about 3 s has phases: step through it every 10 frames and list what appears and what clears in each phase, or a title at its start is lost under what comes later. Number the rows; this inventory is the checklist for step 4. Also write it as `inventory.json` next to SPEC.md: `{"reference":"<the reference video, absolute or relative to inventory.json>","rows":[…]}`, one row per element: `{"id":5,"name":"hand enters left","frame":1600,"box":[0,580,380,460]}` with a reference frame where the element is fully visible and its box in reference pixels, tight around the element alone (look at the still, or take it from `measure.mjs --frames`). A box of the whole frame measures nothing and is reported `UNMEASURED`. One row per persistent object: a slider thumb that travels through four detents is one row for its whole life, and the four labels that switch are four rows; never two rows for the same object in different phases. An element whose content changes while it moves with a group (a menu whose text and fill change while the whole composer pans) gets `"follows": <id>` of a row in the same group whose content stays the same (its footer, its frame); that row is listed before it. Then run `inventory-check.mjs --inventory inventory.json --coverage`: it lists every stretch of frames where part of the reference picture moves (an entrance, a wipe, a scroll) that no row covers. Look at those frames and add the element that moves there; repeat until it reports none UNLISTED, before building anything. A short burst over a large area is usually a transition element (an icon or shape that grows and sweeps across the frame to carry in the next title, a wipe, a flash): it is a row of its own, built as a moving element, never replaced by a cut.
3. **Motion curves.** Run `"$OPENKINO_NODE" templates/motion-check.mjs --inventory inventory.json --out motion-ref.json --emit tracks.js` on the reference. `tracks.js` holds every row's motion measured frame by frame (position path, entrance scale and fade, the frames it is on screen) and `trackAt(id, seconds)`, which returns `null` while the element is off screen, else `{ dx, dy, sx, sy, opacity }` relative to its settled box (`OPENKINO_TRACKS[id].box`, reference pixels). Run it again whenever the inventory changes. These are the keyframes: do not retype or smooth them. Tracks follow position, scale (push-ins, pops) and fades until the element is gone or the shot cuts. A `WARN … mid-motion` line means the row's frame catches the element moving: move the row to a frame where it is still and re-run. A `WARN … flat` line means the box has no edges to follow: draw it around the element with its edges. Check each row's `visible fA-fB` against the stills before building: an element that is on screen longer than its track needs a better frame or box, or `follows`. Rows with many `unsureFrames` (a row of look-alike cards) need a look at the stills. Movement the track does not hold (rotation, a drawn stroke, an element changing shape) is measured with `measure.mjs --extent` as below.
4. **Type and layout.** Measure text cap height or line height against the frame height, and the gap between avatar, name and text. Small text is the most common miss: a card's line of text is often 3 % of the frame height.
5. **Motion texture.** Note how each element moves, not only where: stepped animation (a drawn hand that changes pose every 2 or 3 frames shows as size jumps on exactly those frames and holds between them), draw-on strokes (a line that grows along its path), glows and halos, motion blur and speed lines on fast moves, a tint or pill behind a label. Rebuild them the same way: hold poses for the measured step, animate `stroke-dashoffset` for draw-on, blur filters for glow, and draw your own illustration where the reference uses artwork, in the reference's rendering (stipple or hatch fill, line weight, outline colour): a replaced drawing keeps the look, only the subject is yours.
6. **Rhythm and sound events.** A recreation is judged in motion: its rhythm is the spacing between entrances, cuts and moves, and how they land on the sound. List the frames where sound accents and beats land (pops, alerts, whooshes, ding, the music's downbeats) from `canvas_inspect_media` or the audio levels, and note which entrances and cuts sit on them. Keep those intervals frame for frame: a move that starts a frame late or settles a frame early breaks the pulse even when every still matches. Only the timing is reused.

## 2. Replace content, keep motion

- Keep shot order, element count, positions, sizes, timings and curves. Change only what the user's brief changes.
- Never carry over real people (names, handles, avatars, faces), other brands' logos or screenshots of their product UI, or recognisable copyrighted artwork such as a famous OS wallpaper. Use fictional names or blurred placeholder bars, abstract avatars, an original background (generate it, or use the user's), and the user's logo as supplied.
- At the frame-exact level, swapping the content is not a new design: your own cards, nodes, cursors and colours in place of another brand's UI still sit on the reference element's measured box, moved by its track.
- Never use the reference's soundtrack or music in the delivery. Rebuild sound on the measured events with sound effects the user supplies or you generate with `canvas_generate_media` (there is no bundled sound library now), each placed as its own clip with `apply_edit` `insert` at the event's second: a notification or bubble pop per card, an alert on a dialog, a whoosh plus a ding on a logo reveal. Leave silence where the reference is silent.
- Copy language follows the user's brief; when the brief gives quoted copy in another language than the reference, ask once or keep the reference language and say so.

## 3. Build

One full-frame canvas webpage at the reference's size, fps and length (`html.animation`) draws every inventory row (rows with `"layer": "media"` excepted; inventory order is z-order). Paste the generated `tracks.js` into the page source unchanged, above your own code, and bind photos, logos and fonts in `html.assets`. The page then has one element per row and positions it from its track each frame:

```js
const DEFAULTS = { title: "canvas agents", agents: "Codex\nClaude Code\nGrok\nGemini", accent: "#a4ff24" };
const CONTENT = {
  "1": { mount(el, values) { /* build the row's DOM inside el */ }, render(el, values, t) { /* text/colours; t = reference second */ } },
  "p0": { mount(el) { el.innerHTML = '<img src="/assets/cup" style="width:100%;height:100%;object-fit:cover">'; }, render() {} },
  // … exactly one entry per row id
};
const stage = document.body, els = {};
for (const id of Object.keys(CONTENT)) {
  const [x, y, w, h] = OPENKINO_TRACKS[id].box, el = document.createElement('div');
  Object.assign(el.style, { position: 'absolute', left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', transformOrigin: 'center' });
  stage.append(el); CONTENT[id].mount(el, DEFAULTS); els[id] = el;
}
window.renderFrame = (t) => {
  for (const id of Object.keys(CONTENT)) {
    const k = trackAt(id, t), el = els[id];
    el.style.visibility = k ? 'visible' : 'hidden';
    if (!k) continue;
    el.style.opacity = String(k.opacity);
    el.style.transform = `translate(${k.dx}px, ${k.dy}px) scale(${k.sx}, ${k.sy})`;
    CONTENT[id].render(el, DEFAULTS, t);
  }
};
```

- `el` is the row's measured box: lay out inside it in percentages (`width:100%`, a `viewBox` SVG), never set its position, size, transform, opacity or visibility in `CONTENT`, and never copy numbers out of `tracks.js` by hand. Motion inside a box (a stroke drawing on, typing, a counter, a stepped pose) is drawn in `render` from `t`, with `measure.mjs --extent` keyframes where the box's own track does not hold it.
- Photos and logos inside the graphic are rows like any other, drawn from `/assets/<alias>`, so they move on their measured track. Only footage rows are `"layer": "media"`: draw them in the page too (a bound video seeked in `renderFrame`, since the render has no transparency) or place them as clips under a page that owns no background where they show.
- Recurring forms (cards, dialogs, icons) share one helper; rows differ only by the copy they read from `values`.
- `render_webpage_video` the page into the edit node, `apply_edit` `insert` it at 0 on a new top track with `time:[0, <length>]`, and export. The film's render rate may differ from the reference (24 vs 23.976): the page runs on seconds; check the cut lands on the same displayed frame.

## 4. Measure the render and fix

Export (`export_edit`), check stills on it with `canvas_video_inspect`, then run the **same** measurements with the same crops and boxes on your export and put the two curves side by side in SPEC.md:

- cuts and appearance frames: difference 0–1 frame;
- size and position at each measured keyframe: within about 3 % of the reference;
- holds: still where the reference is still;
- `motion-check.mjs <export> --inventory inventory.json` exits 0 (run it yourself on the staged export; it reports the passed count and the off rows): every row enters, settles, holds and leaves within 1 frame and sits and moves within 2 px of the reference. When the brief changes a text's length, give its row `"align": "center"` or `"right"` as the reference text is aligned, so only that edge is compared; a row that stays off while its stills and playback match is checked against measurement noise by running `motion-check.mjs` on the reference against a re-encode of itself (`ffmpeg -i ref.mp4 -crf 18 ref2.mp4`): a row off there too may be named with its frame in the delivery message;
- every inventory row present in its shot, with its texture (stepping, draw-on, glow): run `inventory-check.mjs` on the export; every row must be `ok` before delivery, then tick it in SPEC.md and look at the stills of rows near the threshold. A row stays non-`ok` only when the brief made the difference (for example the user's monochrome logo where the reference logo is coloured); name each such row with its frame in the delivery message. "Approximated" or "simplified" is a defect, not a reason. A missing or simplified element is a defect to fix, not an adaptation: a reference brush line that threads shapes into a node graph is not replaced by a static grid.

Fix the largest difference first (cut and appearance timing → entrance curves → sizes and positions → type size → sound), re-export and re-measure. Then review playback with `video_compare` at full speed at the cuts and the fastest moves; stills cannot show a pop that is too slow. Motion must be as fluid as the reference: a repeated or dropped frame mid-move, a stutter, an ease that the reference does not have, or a beat that lands off the sound is a defect, fixed before delivery.

## 5. Deliver

Report the edit node and export, the webpage that is its editable source, the replaced content (and confirmation that no reference people, logos, artwork or audio remain), the `motion-check.mjs` passed count on the export with every off row and its frame (never a comparison of your own), and keep SPEC.md with the project so a later revision or another model can continue.

## 6. A recreation is a template

The measured motion is the expensive part; the copy is cheap. Build so the next film only changes values:

- All copy and brand colours sit in the page's `DEFAULTS` (string, number or boolean literals) and every row reads them from `values`. Lists (task cards, chat messages, agent names) are one string each, one item per line, columns split by ` | `. No literal copy left in drawing code, no `values.x || '…'` fallbacks.
- Timing, paths and tracks never read `DEFAULTS`: a text that changes length keeps its box and frames.
- Check it: the default render matches the previous one pixel for pixel, and a render with every text value changed moves nothing but the letters (run `motion-check.mjs <new export>` with a copy of `inventory.json` whose `reference` is the first export).
- A new film from it is a copy of the webpage node with new `DEFAULTS`, rendered into that film's edit node, exported and checked the same way — not a new recreation.
