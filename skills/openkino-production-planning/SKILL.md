---
name: openkino-production-planning
description: Plan an image or short video work in OpenKino from a brief, existing canvas media or an existing edit; inventory the authorized scope and identify gaps before generation.
---

# OpenKino production planning

Preserve the user's subject, product facts, dialogue, requested style, duration intent, aspect and delivery form. Label assumptions; ask only about choices that materially change execution and cannot be read from the current project.

1. Read the bound project and its current capabilities. Selection is a focus, not the full authorized canvas. Use focused queries and follow all relevant pages when inventorying a user-requested whole canvas. Inspect actual media before judging usability; names/prompts describe intent.
2. Reuse an existing plan/cut when continuing. Read exact versions and frozen source ranges. Do not reconstruct the current work from chat memory or create a second competing plan.
3. Arrange the whole work's content and duration before packing generation requests. For multi-shot video load openkino-directing and its shot-design reference first: record each shot's purpose, actual scale/angle, staging and each adjacent cut's new information and motivation in the current plan fields. Declare missing camera coverage before generation. A generation segment may contain several edit shots; do not force each shot into a provider-sized request.
4. Bind proposed shots to exact available assets/candidates and declare missing or unreviewed material. Read current tool schemas for supported parameters and references; never copy capability ranges from memory.
5. Save the plan through the currently exposed validated production-plan command, when available. `canvas_production_plan action=create` saves one structured plan as an expanded webpage on the canvas: pass operationId, title and plan(revision=0), without nodeId/expectedVersion/expectedPlanRevision. The tool renders the webpage from the plan. Use the same tool to update the plan; a separate webpage or placeholder would duplicate it. For a separate reference remake analysis, keyframe analysis, or report requested by the user, use a regular webpage node. Read the returned nodeId for later update/read; those updates require the current target versions. If this runtime lacks that command, report the capability gap and provide a provisional proposal in chat; never claim it was persisted or bypass tools by editing project JSON.
6. Continue authorized local work. Preparation does not authorize paid submission. Do not add music, voiceover, characters or source content without task intent.

For multi-shot continuity, read [continuity](references/continuity.md). For actual review, repairs or delivery load openkino-review-delivery. A narrow crop or rename needs no production plan.

Version counters have different scopes: `projectRevision` is the whole project; `planRevision` (also `plan.revision`) is this plan. Legacy top-level `revision` means projectRevision. Update/archive/record_review use `expectedVersion=version` (node hash) and `expectedPlanRevision=planRevision`; never substitute the project counter. For paged reads follow the exact `nextAction`: `readVersion` seals the entire returned snapshot, including derived facts, and differs from the node `version`. If it changes, restart the read instead of joining mixed pages.

In current runtimes use `canvas_production_plan` list/read/inventory before create/update. A fixed target and the actual cut length are separate facts. Read versions and preserve review history when updating; reviews append through `record_review`, never by rewriting `plan.reviews`. Keep source trims in source seconds and shot duration in 30fps frames. Archive a plan rather than deleting linked media.
