---
name: openkino-promo-edit
description: Cut a promo, event recap, photo montage or brand film (宣传片/活动回顾/照片混剪/嘉宾介绍) in a OpenKino edit node from photos, footage, music and a reference film - beat-aligned cuts, photo push/pull with keyframes, picture-in-picture and split screens on overlay tracks, guest name cards and titles as rendered webpage graphics, then export and verify. Everything stays editable in the edit node and its webpage sources.
---

# OpenKino promo and photo-montage edit

**Recreating a reference video (复刻/仿做/"make one like this" from a supplied film): before any other tool call, `load_skill` `openkino-motion-graphics` with `files:["references/recreate.md"]` and follow it. Recreation is measured: `inventory.json`, `templates/motion-check.mjs` numbers, and a passing motion-check on the export. Building from looks and describing the result as approximated is not a recreation.**

**When to use**: only when the user asks for a promo, event recap, music-driven photo montage or guest introductions, or gives a style reference film. A few photos laid out to a given length with captions is an ordinary edit: use `openkino-video-editing` instead.

Load with `openkino-video-editing` (the `read_edit` → `apply_edit` → `export_edit` loop, hard rule against pre-rendering) and `openkino-motion-graphics` (titles and name cards). The film is assembled on an edit node with clips; every photo, layout and cut stays editable, and every card stays editable in its webpage. Never render shots, collages, split screens, Ken Burns moves or name cards with Python/PIL, ffmpeg or any other script, and never install Python or packages.

References (read when needed): `references/reference-film.md` (breaking down a reference film, contact sheets), `references/music.md` (full music steps), `references/guests-and-cards.md` (guest identification, photo choice, photo motion, PiP/split, card system and type sizes, looks), `references/verify.md` (full review checklist and delivery).

## 1. Brief and material

When the user asks for the film ("剪成一个宣传片"), deliver a finished, exported first cut in the same turn - sourcing, cut, music, cards, export and verification - even when the request also says to download or prepare material first. Open questions (a guest's full name, a doubtful photo match) go in the final report beside the finished cut, using the best available answer in the film.

Confirm only what changes the result: platform and aspect ratio, target length, tone, voiceover, and the exact text for titles and cards. Ask once for missing names; never invent people, titles or facts.

Import photos, footage, logo and music to the canvas, then `create_from_nodes` for an edit node (`compositionWidth`/`compositionHeight` set the stage; later `apply_edit` `{op:"stage", w, h}`). Look at the photos themselves (`canvas_inspect_media` `kind:"image"` per photo; hand large batches to `openkino-media-viewer` subagents, several in parallel, each returning a numbered list): group by subject and moment, mark the strongest, duplicates, portrait vs landscape, and which photo shows each named guest. Metadata does not tell you who is in a picture.

Preferred photos ("优先使用", retouched or selected picks) all go in by default, each replacing its album original and burst neighbours; a guest's preferred photo is that guest's shot. Leave one out only for a concrete reason; the report lists them as `n/total` with each unused one's reason, counted from the clips' `src` in `read_edit` before export.

## 2. Reference film

When given a reference film, measure it with `canvas_video_inspect` `mode:"cuts"` (shots = cuts + 1) plus `canvas_video_inspect` `times` at shot midpoints, judge doubtful cuts on those frames, and write its element list (copy, collages, splits, PiP, transitions, opening title, closing card). Map every element to a planned moment; write original copy (never reuse its lines); an element left out gets a reason in the report. Borrow visual language, not content. Unless the user sets a length, duration and cut count follow the reference within about ±15%; when photos run short use more different photos, not stretched shots or looped music. Details: `references/reference-film.md`.

## 3. Music (default: the reference film's music)

User-supplied or generated music is used directly. **Default without being asked**: with a style reference and no other music, the film MUST use the reference's music (`canvas_edit_media` `extract_audio`), placed on its own audio track. OpenKino cannot separate music from vocals locally: if the reference has voice-over or vocals, say so and ask for a music-only file, or use the full mix when its vocals suit the film. Fit length at bar boundaries with overlapping music clips and short `fade`s at the seams (there is no equal-power crossfade asset now; check the seam by ear on the export); never time-stretch or pitch-shift. Get beats with `canvas_run_steps` `analyze_audio` on the music node (`beats.beats`, `beats.downbeats`, `hits`, in source seconds) and convert them to film seconds through the music clip's `at` and `time`; convert again after moving or retiming it. Never deliver a silent cut, never synthesize music or write a beat detector; the report says where the music came from. Steps: `references/music.md`.

## 4. Plan the cut on the beat

Table before building: `# | time | section | layout | photos/clips | motion | text | reference element`; every reference element appears.

- Cut on beats, not every beat: 2–4 beats in intro/emotional parts, 1–2 in builds and the drop, hold on the final hit; typically one change every 1.5–3 s. Vary scale and layout; never several similar photos in a row.
- Each photo once per film (a PiP/split panel counts as a use; a continuous push-in or pan on one shot is the same use). Fast cuts need more photos, not repeats: draw extra shots from the full album before shortening the film; list each clip's source file before export and confirm none repeats. A non-guest attendee may lead at most one shot.
- Every named guest gets their own shot and lower-third name card in every version, unless the user names fewer; never put a guest card on a shot where the guest cannot be picked out. Pick each guest's photo by side-by-side comparison and reject bad expressions, closed eyes, blur or blocked faces. Rules for identifying guests, pairing two guests and choosing photos: `references/guests-and-cards.md`.
- Snap cuts to beat times in film seconds (shots may start 1–2 frames early). Fill the table's times with a short Bash script (`awk` or `python3`) from the saved beat list, not by converting beats one by one in your reasoning. The first shot starts where the music clip starts so the video does not open on an empty picture.

## 5. Build natively

- **Base track**: photos and clips on track 0 at the plan's `at` seconds, a still's length as `time:[0, <seconds>]`, footage `time:[in, out]` in source seconds, all in one `apply_edit` call (`create_from_nodes` already lays the pictures end to end; then `move` and `props` them onto the plan). Without a `box` a picture is the stage, contained (`object-fit: contain`); give full-frame photos clip `style` `object-fit: cover` (`props`), and check portraits on the export.
- **Live-speaker push-ins**: Inspect the full source scene at the intended range's start, middle and end, identify the person actually speaking, and exclude projected/slide portraits, picture-in-picture faces and audience backs. Face/body detections are candidates, never proof of the speaker; do not select by largest/first face or write a replacement detector. Apply `motion` keyframes (`scale`, `translate`) only to the visually verified subject, then inspect the export at the same times. If verification fails, keep the wider composition and report the omitted push-in.
- **Photo motion (default)**: every photo shot of 20 frames or more moves over its whole duration (guest card shots push in on the face 100%→110–115%; others alternate push/pull/pan, ≥8% change, never the same direction twice in a row), all keyframes in one `apply_edit` (`props` `motion` per clip), picture always covering the frame.
- **PiP/splits** on higher tracks (`track:{insert:0}` makes a new top track), each panel sized by its clip `box`, with a full-frame background underneath; **titles and name cards** as one card system (one type pairing, colours, margin grid, running element) of webpages, one copy per guest with its own `DEFAULTS`, entrance on a beat.
- **Guest name cards are overlays (default)**: a lower third over the guest's full-frame photo (the card webpage draws the photo under it, since renders have no transparency), at most about one fifth of the frame height; never a split layout where the card takes half the screen. Name ≥84 px, role ≥26 px at 1080p.
- Keep photo looks natural; hard cuts on beats by default, transitions only where the reference uses them, built from overlapping clips with `fade`, `motion` and clip `style` filters (no baked clips). Music at full level without voiceover, −18 to −12 dB under it; picture never outlasts the music.

Exact parameters for motion, PiP, cards, type and looks: `references/guests-and-cards.md`.

## 6. Verify and deliver

`read_edit`, `export_edit`, then one `openkino-media-viewer` subagent review of the export at the listed times (every card, collage/PiP/split, transition, title, closing card, end of the largest moves); fix findings in one `apply_edit` batch, export again and re-check only changed times. After two review rounds, export and list remaining cosmetic notes; a wrong person under a card, an unreadable card, a gap or black frame, or an exposed edge is never left for the list. Full checklist: `references/verify.md`.

Show the edit node link, the plan table, borrowed reference elements (and any left out, with the reason), preferred photos used, the music source, and what was checked. Say plainly if a look had to be approximated. Revisions edit the same edit node; never start over from a rendered export.
