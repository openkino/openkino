---
name: openkino-review-delivery
description: Inspect actual OpenKino media, compare takes and check cross-shot continuity; repair a specific shot, preview/adopt/revert candidates and verify an editable cut or export. Distinguish sampled evidence from full picture/audio review and record exact source ranges.
---

# OpenKino review and delivery

Read the selected cut, its locked tracks and exact candidate identities; read all candidate pages before claiming all takes were considered. Use actual image/video tools: a ready task, prompt, title, preview URL or preview document is not viewed media. A clip or source file is a container, not a shot: infer internal cuts from actual pictures (`canvas_video_inspect` `mode:"cuts"`), not clip count. Keep observed discontinuity separate from its unverified cause; do not infer AI generation, retouching or provenance from an odd-looking detail.

For an edit node, `read_edit` gives its clips (`src`, `at`, `time` [in,out] in source seconds, `speed`) to translate source time to film time; it may have no export yet. For source and film frames or a scene-by-scene breakdown read [edit frames](references/editor-frames.md). Before recording any review claim or formal issue read [evidence](references/evidence.md) in full. For repetition, order or small-object state questions read [action timing](references/action-timing.md) before closing the question.

## Review and selection

1. Establish the review question and expected content from the brief/plan. For video cut quality load openkino-directing with references/shot-design.md and references/review.md: compare every adjacent pair's actual scale/angle, cut motivation and spatial/action relationship. Similar-axis, similar-scale unmotivated cuts cannot pass as natural continuity; preserve intentional long takes/jump cuts when the task supports them.
2. Start with a bounded overview, then inspect relevant intervals or exact frames. Reuse evidence for unchanged assets; fetch missing detail.
3. Record findings against asset/version/source range (both ranges for a seam), expected vs observed.
4. Compare usable candidates and explain adoption from observed content, via existing slot review/adoption commands with stable operation IDs. Adoption itself does not prove review.
5. If no take is usable, report the gap and suggest crop/trim/another candidate/targeted regeneration. Never adopt a placeholder as accepted work.

For a saved production plan, `canvas_production_plan action=record_review` appends issue history with a stable issueId: read its schema and plan version first, record expected/actual/recommendation with exact evidence (both shotIds and source ranges for a seam), resolve with a separate event after a validated repair, then recheck. Only rechecked observations pass an issue; a resolved flag alone is insufficient.

Agent evidence is bounded to full-image or decoded video samples returned in this turn, at exact actual timestamps. Crops alone cannot establish a full-frame claim; continuous motion and audio stay not reviewed when the host cannot supply them. Requirement/source changes and cut trims stale prior results; read the latest review status before delivery. Never convert a sampled pass into full-film acceptance.

## Revision and delivery

Identify the smallest effective treatment: trim a repeated action, choose a usable take, adjust a local edit, or prepare a targeted regeneration; a focused repair does not rebuild the whole work. For awkward same-angle cuts or missing coverage load openkino-directing (shot-design/review): a trim cannot create a new angle; check genuine coverage, remove an unnecessary cut, or declare a supplemental-shot gap. Crop/zoom, mirror and transitions do not prove a changed viewpoint; a revised proposal is not a repaired or accepted film.

1. Read the edit with `read_edit` and plan the change as `apply_edit` ops against its `rev` (openkino-video-editing). Keep source identity and source seconds (`time`) separate from film placement (`at`).
2. State the exact effect before applying: picture duration, seams, the clip's own sound, separate audio tracks. Changed picture speed requires explicit acceptance; never silently retime. Locked tracks are the user's: ask first.
3. Apply in one `apply_edit` with the current `rev`; when the result says `rebased:true`, `read_edit` again before anything else. Originals stay in the film's assets/; a reverse op (re-insert, move back, the old trim) is the recovery path.
4. `read_edit` again, then inspect the changed region plus adjacent seams on a fresh export, and the affected sound as far as actually available.
5. Deliver the editable edit node when editing was requested; export when requested or agreed: `export_edit` (it returns when the file is done and adds it as the next version of the edit's output node), then verify the persisted output version and the actual file (`canvas_video_overview`, `canvas_video_inspect` at cut points), not just a successful call. Use `canvas_stage_assets` to copy a saved file to a requested destination. List checked and unchecked items with frame times.

Code-rendered films (renderSource delivery and revision): read [code-rendered films](references/code-rendered-films.md); new recreations of a reference follow openkino-motion-graphics (recreate a reference). Interruptions and uncertain submissions: read [recovery](references/recovery.md). For canvas repair, undo and library mechanics load openkino-canvas's registered existing-operations reference. Report unresolved checks precisely.

## Repair ladder (cheapest first, zero re-generation preferred)

Try in order and stop at the first that fixes the defect: 1) trim bad head/tail frames or pick another take; 2) normalize loudness; 3) local cleanup of a small artifact; 4) upscale only if resolution is the sole issue; 5) regenerate. When regenerating, change exactly one variable in the prompt and keep every part that already worked.

Single-variable fixes: blink/eye glitch or drifting face -> add the identity reference again, do not reword the scene; mouth moves in a silent shot -> state "lips gently closed, not speaking"; unwanted background music -> state "no background music, natural ambience only"; hands deformed -> simplify the hand action to one clear gesture; jump at the seam -> match the next shot's first-frame description to the previous shot's last frame; text garbled -> remove text from the prompt and add it as an editable timeline title.

## Post-edit automatic check

After any timeline change inspect sampled frames at every seam and at the first/last second for black frames, frozen frames, white flashes and jumping frames; target about -14 LUFS for finished social cuts when audio is available. Report findings with exact film times (for example 12.5s) so the user can jump to them in the editor; say plainly what was not reviewed.
