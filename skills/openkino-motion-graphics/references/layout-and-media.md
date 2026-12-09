# Layout and media

## Text layout

Design the settled frame as a real layout: flexbox or grid, `gap`, `padding`, `maxWidth`, `lineHeight` and natural wrapping. Do not stack readable text with independent hardcoded `top` values unless it is deliberate typographic art.

Editable text can grow. Reserve room for longer copy (a long Chinese or Western name, a two-line title), allow wrapping (`whiteSpace: "normal"`, `overflowWrap: "break-word"`), and reduce size or change form when it cannot fit. Avoid forced line breaks in dynamic text.

Transforms do not affect layout: leave headroom for the largest scaled, sliding or staggered state so readable text never collides.

## Connected shapes and symbols

A character, icon or compound shape is one entity: draw it in one SVG coordinate space with named anchors. Never rely on Unicode arrows, triangles, emoji, dingbats or icon fonts (`→`, `▶`, `➤`) as required visuals; draw them with CSS geometry or inline SVG paths, shaft and tip in one SVG.

## Media with graphics

Default to separate clips when a design combines media with graphics:

- Background paper, texture or colour field: a still or video clip (or a full-frame graphic) on a lower track.
- Event photos, portraits, product shots and footage: their own clips, positioned with the clip `box`, trimmed with `time`, moved with `motion` keyframes and treated with clip `style` filters (`apply_edit` `props`).
- Type, shapes and animated decoration: graphic renders on a higher track. A render is opaque, so a graphic that must sit over a photo either draws that photo itself (bound in `html.assets`) or is light type on black placed with `mix-blend-mode: screen` and checked on the export.

Plan track order, the media rectangle, start/length and entry timing before authoring, and state which layers live outside the graphic so the photo is not redrawn inside it. Apply black-and-white, grade or grain to the media clip, not to foreground text.

Draw media inside the graphic only when the mechanism or the opaque render requires it (image-filled lettering, a photo inside an animated mask, a card over a photo). Bind it in `html.assets` with the project asset id and verify it renders.

## Name cards and lower thirds

- One design, many copies: `DEFAULTS` holds name, title/role, optional organisation and accent colour; each guest is a copy of the webpage node with its own `DEFAULTS`, rendered and placed as its own clip.
- A guest name card is a lower-third overlay on top of that guest's full-frame photo: the photo stays the subject on its own track, the card occupies at most about one fifth of the frame height. Do not build a split layout where the card takes half the screen.
- Readable at 1080p: name at least 84 px, role at least 26 px, inset about 96–110 px from the side and 80–100 px from the bottom, with a soft gradient behind text on bright photos; scale by frame height for other sizes.
- Sit beside, not on, the face; keep clear of captions and the frame edge safe area; match the side to the person's look direction.
- Enter in 0.3–0.6 s, hold long enough to read twice (about 2–4 s), exit cleanly before the shot ends.
- The card is drawn over that guest's photo inside the page (photo bound in `html.assets`, rendered as the full shot), because the render has no transparency; a small portrait in the card is drawn there too.

## Overlay review

Check the export (`canvas_video_inspect` `times`) at entry, the settled frame with most content and exit: subject and caption overlap, reading time, crop, spacing and legibility at viewing size. Fix composition problems with placement and internal design problems in the source.
