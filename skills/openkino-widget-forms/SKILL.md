---
name: openkino-widget-forms
description: Render structured interactive forms and next-step actions in the OpenKino Agent panel using fenced `openkino-form` and `openkino-actions` JSON blocks.
---

# OpenKino Reply Forms

When collaborating inside the OpenKino Agent panel, emit a fenced `openkino-actions` or `openkino-form` JSON block directly in your reply text (not as a tool call), then end the turn for the user's submission. External MCP clients (Claude Code, Codex) without a built-in panel should use `canvas_request_form` for media picks/uploads and plain text for other questions.

## Rules

- Use `openkino-actions` at the very end of the reply for a single text-only next-step pick; use `openkino-form` for multi-field input, file uploads, or gallery media selection.
- Keep all labels in the user's language and ask only what changes the result.
- Emit valid JSON inside the fenced block; use at most one interactive block per reply.

## Quick Actions (`openkino-actions`)

````markdown
```openkino-actions
["Generate all six shots", "Redo shot 3 first", "Switch to 9:16"]
```
````

## Structured Form (`openkino-form`)

Top-level JSON object: `{ "title"?: string, "submitLabel"?: string, "fields": Field[] }`.

Supported field `type` values:

- `"radio"` — single choice: `{ "id": "ratio", "type": "radio", "label": "Aspect ratio", "options": [{ "value": "16:9", "label": "16:9 Widescreen" }, "9:16"], "allowCustom": false, "default": "16:9" }`.
- `"checkbox"` — multi-select pills: `{ "id": "mood", "type": "checkbox", "label": "Visual mood", "options": ["Noir", "Warm analog"] }`.
- `"input"` — single-line text (`"format": "url"` for links): `{ "id": "title", "type": "input", "label": "Title", "placeholder": "Untitled" }`.
- `"multiline"` — multi-line text: `{ "id": "notes", "type": "multiline", "label": "Director notes", "rows": 3 }`.
- `"number"` — bounded numeric input: `{ "id": "duration", "type": "number", "label": "Duration", "min": 1, "max": 15, "step": 1, "default": 5, "unit": "s" }`.
- `"upload"` — local file picker: `{ "id": "refs", "type": "upload", "label": "Character photos", "accept": "image/*", "multiple": true }`.
- `"gallery"` — visual media card grid: `{ "id": "hero", "type": "gallery", "label": "Choose hero frame", "multiple": false, "readonly": false, "items": [{ "nodeId": "NODE_ID" }, { "assetId": "ASSET_ID" }, { "value": "v1", "label": "Frame A", "src": "https://..." }] }`.
