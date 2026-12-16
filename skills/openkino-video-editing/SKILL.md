---
name: openkino-video-editing
description: Edit existing videos, photos and music (剪辑/视频剪辑/成片) in editable OpenKino edit nodes - assemble canvas media into a film, trim, split, move and layer clips, fades, speed and volume, then export the film back to the canvas. The delivered film always stays editable in the editor.
---

# OpenKino video editing

An edit node is a film: its folder (film.html plus assets/ and saved/) is the single source of truth, and the canvas card shows it. The user edits the same film in the editor; you edit it through the edit tools (`list_edits`, `create_from_nodes`, `add_canvas_media`, `list_edit_library`, `add_edit_library_item`, `read_edit`, `apply_edit`, `export_edit`, `open_edit`). Tool schemas at call time are the source of truth.

Core loop: `list_edits` or `create_from_nodes` → `read_edit` → (`list_edit_library` / `add_edit_library_item` for editable titles, cards, transitions or effects) → `apply_edit` → `read_edit` again to check → `export_edit` → look at the exported video on the canvas.

**Timeline-first rule (never bake over footage):** keep source video/photo clips, transparent editable title/text cards, caption tracks, transitions and audio on separate timeline tracks inside the edit node so the user sees every step of the edit and can manually adjust text, timing, position or style in the editor. Never render footage together with title cards, transitions or captions into one opaque MP4 via `render_webpage_video` or external scripts.

## Identify the target

- `list_edits` lists the project's edit nodes. A new cut gets a new edit node from `create_from_nodes` (canvas video/image/audio nodes or a group); never repurpose an existing edit for a new film.
- `create_from_nodes` lays the media out as a rough assembly: pictures end to end on track 0, standalone audio on its own track from 0. Give the deliverable size as `compositionWidth`/`compositionHeight` (otherwise the first picture's shape). Media you will place yourself (music for a beat cut, a style reference) go in `unplacedNodeIds`: they join assets/ without landing on a track.
- `add_canvas_media` brings more canvas media into an existing edit's assets/; place it with an `insert` op.
- Tools take an optional `editNodeId`: the named edit, else the open one, else the only one. With several and none open, the error lists them; pick from that list, never guess.
- `open_edit` only when the user asks to see the editor; reading, editing and exporting never need it.

## Read, then edit

`read_edit` returns the stage size, the tracks with their clips (`id`, `src`, `at`, `time` [in,out] in source seconds, `speed`, `volume`, fades, …), `media` (each clip's local `path`, probed `width`/`height`/`duration`, and `hasTranscript` sibling `.vtt` flag), `sources` (canvas source nodeIds, if any), and `rev`. Plan every `apply_edit` against that `rev` as `base`; the result returns the next `rev`. When the user changed the film meanwhile, Studio rebases by clip id and says `rebased:true`: read again before the next edit.

- **Never pass an un-exported edit node (`node.edit` without an exported video asset) to `canvas_inspect_media`, `canvas_video_overview`, or `canvas_transcription`.** If the user imported footage directly inside the editor (`sources` is empty), read `media[].path` from `read_edit` (note: `canvas_read_nodes` does not have a `"media"` field; use `read_edit` for internal clip paths). When you need to transcribe or inspect that internal source file, call `canvas_import_files` with `[media[0].path]` (instant) and run `canvas_transcription` / `canvas_inspect_media` on the imported node—never run a slow throwaway `export_edit` just to transcribe.
- **Check stage orientation before cutting or exporting:** if `doc.stage` is the default `1920×1080` while `media[0]` is vertical (e.g. `720×1280` pillarboxed inside a narrow `box`), fix the stage in the same `apply_edit` with `{op:"stage", w, h}` and clear the letterbox `{op:"props", edits:[{clip, prop:"box", value:null}]}` so the export matches the footage with zero black bars.

All times are seconds. Clips are addressed by `id`, tracks by index (0 is the bottom picture track; higher tracks cover lower ones; audio tracks mix). Ops, applied in order as one edit:

- `{op:"insert", clip:{src:"assets/<file>", time:[in,out]}, at, track}`; `track:{insert:n}` makes a new track at n (overlays, music).
- `{op:"remove", clip}` · `{op:"move", clip, at, track?}`
- `{op:"split", clip, left:{...}, right:{...}}`: the halves' props, e.g. `left:{end:4}`, `right:{start:4, at:...}`.
- `{op:"props", edits:[{clip, prop, value}]}`: `at`, `start`/`end` (trim, source seconds), `volume`, `speed`, `gainDb`, `fade` ([in,out] seconds), `track`, `box`; `value:null` removes it.
- `{op:"track", track, field:"locked"|"hidden"|"muted", value}` · `{op:"stage", w, h}`.

Removing a clip leaves a gap; move the following clips with `at` when the cut should close up. Locked tracks are the user's: ask before changing them. Whenever more than a few numbers need working out (beat times, a run of `at` values), compute them with a short script, not in your reasoning.

Do clear mechanical edits directly; for creative work ask only about preferences that materially change the result. Reconcile an uncertain result by reading state (`read_edit`), never by replaying the edit.

## Speech-led footage

Talking head, interview, podcast or lesson (口播/访谈/去口癖/删停顿): cut on the speech first, then everything else.

1. For transcription, **use free local `canvas_transcription(action:"start", engine:"local")`** on the canvas source node (do NOT probe `canvas_platform(capability:"transcribe")` when the user is not signed in — that only fails with `LOGIN_REQUIRED`). If `read_edit` already reports `hasTranscript: true`, read the sibling `.vtt` directly. Then read the full SRT with `canvas_read_nodes` (`fields:["text"]`). Times there are source seconds of that media.
2. Give the user a deletion table before cutting anything beyond plain hesitation sounds: source in/out, the words, why, the context kept, seconds saved, doubts. Cut only ranges they confirm; a pause threshold is not permission. Keep negations, numbers, conditions, quotes, whole syllables and meaningful pauses; never delete 呢/啊/嗯 wholesale; never stitch across two different takes of a sentence.
3. Turn the confirmed kept ranges into clips with a short script: one `split` per cut point (or `insert` of the same `src` with each kept `time`), `remove` the cut parts, and `move` the rest end to end so no gap is left. Apply them as one `apply_edit`.
4. `read_edit` and check each seam: the sentence before and after is whole, and the duration equals the sum of kept ranges. You cannot hear the audio: say the seams still need a listen.

Captions: use the same `read_edit` → `apply_edit` path. A completed `canvas_transcription` result is an editable timed SRT; read the transcript text, then submit one `{op:"captions", at:0, text:"<SRT>", name:"Captions", captions:{label:"Captions"}}` op. Studio converts it to WebVTT, adds the caption track, and `read_edit` must show the new track before `export_edit`. Do not send the user to the editor panel when the request is to add captions. Only visible caption tracks are burned into `export_edit`; check `read_edit.captionTracks` (`hidden`, `exported`, `autoTranscript`) before exporting. Studio may add a speech-transcript caption track by itself; it starts hidden, so leave it hidden unless the user asked for captions, and turn any unwanted visible caption track off with `{op:"track", track:<index>, field:"hidden", value:true}`.

## Titles, text cards, transitions and effects on the timeline

Always add titles, opening cards, lower thirds, chapter cards, end cards, transitions and visual effects directly onto the edit node's timeline instead of baking them into a rendered video:

1. Call `list_edit_library` (`category:"text"` for titles/cards, `"transition"`, `"effect"`, `"filter"`, `"sticker"`, `"sound"`, or `"music"`) to pick a built-in transparent component (`itemPath`, e.g. `openfilm/text/lower-simple`, `openfilm/text/chapter`, `openfilm/text/end-thanks`).
2. Call `add_edit_library_item` with `editNodeId` and `itemPath`. It installs the editable HTML component into the edit's `saved/` folder and returns a ready `clip` plus `editableProps` (its `data-props` selectors and CSS variables).
3. Place the component with `apply_edit` `{op:"insert", clip:{...clip, time:[0, duration], overrides:[{at:"<selector>", text:"..."}, {at:":root", style:{"--color":"#ffffff"}}]}, at:<seconds>, track:{insert:0}}` on a track above the footage (track 0 is on top). Use `props` (`box`, `fade`, `motion`) to position or animate it.
4. Keep the underlying video/photo clip untouched on its own lower track so the user can open the edit node, see every card on the timeline, and edit copy, color, position or duration directly by hand.

## Verify and deliver

Before export, `read_edit` once more and check the order, the trims, that no clip overlaps another on its track, and that no unintended gap or audio outlasts the picture. `export_edit` renders the film and adds the video to the canvas as the next version of the edit's output node; it returns when the file is done. Then look at the export with `canvas_video_overview` (and `canvas_video_inspect` for cut points), and check its length against the request.

Report in the user's language: what changed, the export's length and size, which moments you looked at (with their times) and what you did not check. On failure, give the real error.

## Talking-head and spoken edits

Lock the spoken timeline first (cuts on complete sentences, never splice across repeated takes mid-sentence), then add title cards, captions, b-roll and music in that order, re-checking speech after each layer. Prefer free local processing (denoise, trim) before any paid audio generation, and confirm with the user before a paid or ambiguous audio change.

## Video voice swap and stem separation

To replace a speaker's voice in a video while keeping timing and background music:
1. Run `canvas_transcription` on the source video to obtain verbatim dialogue.
2. If the source has music/ambience to keep, separate its audio with an audio node set to `openkino/seed-stems` (connect the source audio, returns separate `人声`/`音效`/`背景音乐` audio nodes).
3. Create an audio node set to `openkino/seed-voice`, attach the target voice sample audio (5–10s clean speech, referenced as `@音频1` in the prompt) and the source video (for pacing/lip timing), and put the verbatim dialogue in the prompt (avoid style words like "播音腔" when locking natural timbre).
4. Mute the original speech in the edit node and layer the new `seed-voice` track plus the separated `背景音乐`/`音效` stems on separate audio tracks so the user can adjust balance on the timeline.
