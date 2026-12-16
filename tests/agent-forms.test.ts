import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { splitReplyChoices } from "../packages/shared/ipc/agent-choices";
import {
  answerText,
  formatWidgetAnswers,
  hasReplyWidget,
  parseOpenKinoForm,
  splitReplyWidgets,
} from "../packages/shared/ipc/agent-widget";
import { openkinoAgentPrompt } from "../apps/desktop/main/agent/system-prompt";

describe("OpenKino native reply forms and actions", () => {
  it("parses openkino-form fenced JSON blocks across all supported field types", () => {
    const reply = [
      "Please confirm the cut settings:",
      "",
      "```openkino-form",
      JSON.stringify(
        {
          title: "Shot setup",
          submitLabel: "Start",
          fields: [
            {
              id: "ratio",
              type: "radio",
              label: "Aspect ratio",
              options: [{ value: "16:9", label: "16:9 Widescreen" }, "9:16"],
              allowCustom: false,
              default: "16:9",
            },
            { id: "mood", type: "checkbox", label: "Mood", options: ["Noir", "Warm"] },
            { id: "url", type: "input", label: "Reference link", format: "url" },
            { id: "notes", type: "multiline", label: "Notes", default: "Line 1\nLine 2\nLine 3\nLine 4" },
            { id: "duration", type: "number", label: "Duration", min: 1, max: 15, step: 1, default: 5, unit: "s" },
            { id: "refs", type: "upload", label: "Character photos", accept: "image/*", multiple: true },
            {
              id: "hero",
              type: "gallery",
              label: "Choose hero frame",
              multiple: true,
              items: [
                { nodeId: "node_1", label: "Take 1" },
                { assetId: "asset_2", label: "Take 2" },
                { value: "ext_3", label: "External", src: "https://example.com/a.png" },
              ],
            },
          ],
        },
        null,
        2,
      ),
      "```",
    ].join("\n");

    expect(hasReplyWidget(reply)).toBe(true);
    const segments = splitReplyWidgets(reply);
    expect(segments).toHaveLength(2);
    expect(segments[0]).toEqual({ type: "text", text: "Please confirm the cut settings:\n\n" });
    expect(segments[1]?.type).toBe("widget");
    if (segments[1]?.type !== "widget") return;

    const { widget } = segments[1];
    expect(widget.title).toBe("Shot setup");
    expect(widget.submitLabel).toBe("Start");
    expect(widget.fields.map(f => f.kind)).toEqual([
      "single",
      "multi",
      "text",
      "textarea",
      "number",
      "files",
      "visual",
    ]);

    const radio = widget.fields[0]!;
    expect(radio.kind === "single" && radio.allowOther).toBe(false);
    expect(answerText(radio, "16:9")).toBe("16:9 Widescreen");

    const gallery = widget.fields[6]!;
    expect(answerText(gallery, ["node_1", "asset_2"])).toBe("Take 1, Take 2");
    expect(formatWidgetAnswers([{ label: "Aspect ratio：", value: "16:9 Widescreen" }])).toBe(
      "Aspect ratio：16:9 Widescreen",
    );
  });

  it("hides unfinished streaming openkino-form and openkino-actions fences until closed", () => {
    const partialForm = 'Hold on:\n\n```openkino-form\n{"fields":[{"id":"a"';
    expect(hasReplyWidget(partialForm)).toBe(true);
    expect(splitReplyWidgets(partialForm)).toEqual([{ type: "text", text: "Hold on:\n\n" }]);

    const partialActions = 'Storyboard ready.\n\n```openkino-actions\n["Generate all"';
    expect(splitReplyChoices(partialActions)).toEqual({ body: "Storyboard ready.", options: [] });
  });

  it("splits trailing openkino-actions JSON arrays and leaves malformed blocks visible as text", () => {
    const reply = 'Done with storyboard.\n\n```openkino-actions\n["Generate all six shots", "Redo shot 3"]\n```\n';
    expect(splitReplyChoices(reply)).toEqual({
      body: "Done with storyboard.",
      options: ["Generate all six shots", "Redo shot 3"],
    });

    const malformed = "Check this:\n\n```openkino-form\n{not valid json}\n```";
    expect(parseOpenKinoForm("{not valid json}")).toBeNull();
    const segments = splitReplyWidgets(malformed);
    expect(segments.every(s => s.type === "text")).toBe(true);
  });

  it("keeps OpenKino prompt, Skill, and parser free of legacy XML widget syntax", () => {
    const legacyXml =
      'Pick one:\n<widget><form-single id="x" label="X" options=\'["a|A"]\'/></widget>\n<choices options=\'["Go"]\'/>';
    expect(hasReplyWidget(legacyXml)).toBe(false);
    expect(splitReplyWidgets(legacyXml).every(s => s.type === "text")).toBe(true);
    expect(splitReplyChoices(legacyXml).options).toEqual([]);

    const skillText = fs.readFileSync(
      path.resolve(import.meta.dirname, "../skills/openkino-widget-forms/SKILL.md"),
      "utf8",
    );
    for (const doc of [openkinoAgentPrompt, skillText]) {
      expect(doc).toContain("openkino-form");
      expect(doc).toContain("openkino-actions");
      expect(doc).not.toMatch(/<widget\b|<form-single\b|<form-visual\b|<visual-option\b|<choices\b/i);
    }
  });
});
