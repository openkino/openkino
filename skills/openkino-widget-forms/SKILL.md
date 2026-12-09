---
name: openkino-widget-forms
description: Render structured interactive forms in the OpenKino Agent panel using `<widget>` and `<choices/>` markup for multi-field inputs, file uploads, and visual media selection.
---

# OpenKino Reply Forms

When collaborating inside the OpenKino Agent panel, emit `<choices/>` or `<widget>…</widget>` directly in your reply text (not as a tool call), then pause for the user's submission. External MCP clients (Claude Code, Codex) without a built-in panel should use `canvas_request_form` for media picks/uploads and plain text for other questions.

## Rules

- Use `<choices/>` for a single text-only pick; use `<widget>` for multi-field input, file uploads, or visual media selection.
- Keep labels in the user's language and ask only what is needed.
- XML-escape dynamic attribute values (`&`, `"`, `'`, `<`, `>`).

## Supported Fields inside `<widget>…</widget>`

- `<form-single id="..." label="..." options='["value|Label"]'/>` — single choice (`allow_other="false"` for closed lists, `default="..."` to preselect).
- `<form-multi id="..." label="..." options='["a","b"]'/>` — multi-select pills.
- `<form-text id="..." label="..." placeholder="..."/>` — single-line text (`type="url"` for links).
- `<form-number id="..." label="..." min="1" max="15" step="1" default="5" unit="s"/>` — bounded numeric input.
- `<form-textarea id="..." label="..." rows="3"/>` — multi-line text input.
- `<form-files id="..." label="..." accept="video/*" multiple="true"/>` — local file upload picker.
- `<form-visual id="..." question="...">…</form-visual>` — visual card grid containing `<visual-option node-id="NODE_ID"/>`, `<visual-option asset-id="ASSET_ID"/>`, or `<visual-option value="..." name="..." media="https://..."/>`. Supports `multiple="true"` and `readonly="true"`.
