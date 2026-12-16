import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreativeSkills } from "../apps/desktop/main/agent/creative-skills";
import { createSkillDraftInbox } from "../apps/desktop/main/agent/skill-draft-inbox";
import {
  consumePendingSkillDraft,
  resetPendingSkillDraftConsumer,
  type SkillDraft,
} from "../apps/desktop/renderer/home/skill-draft-consumer";
import { parseSkillLink } from "../packages/shared/domain/canvas-link";
import { skillDraftPrompt } from "../packages/shared/domain/skill-drafts";
import registry from "../skills/registry.json";

describe("openkino://skills/openkino-video-report deep link", () => {
  afterEach(() => {
    resetPendingSkillDraftConsumer();
  });
  it("parses openkino://skills/openkino-video-report and rejects malformed links", () => {
    expect(parseSkillLink("openkino://skills/openkino-video-report")).toEqual({
      skillId: "openkino-video-report",
    });
    expect(parseSkillLink("openkino://skills/openkino-video-report?foo=bar")).toBeUndefined();
    expect(parseSkillLink("openkino://skills/openkino-video-report#sec")).toBeUndefined();
    expect(parseSkillLink("openkino://other/openkino-video-report")).toBeUndefined();
    expect(parseSkillLink("https://desktop.openkino.app/skills/openkino-video-report")).toBeUndefined();
  });

  it("offers and injects the video-report starter draft end-to-end into the renderer consumer", async () => {
    const parsed = parseSkillLink("openkino://skills/openkino-video-report");
    expect(parsed).toEqual({ skillId: "openkino-video-report" });

    const prompt = skillDraftPrompt(parsed!.skillId);
    expect(prompt).toBeDefined();
    expect(prompt).toContain("openkino-video-report");
    expect(prompt).toContain("视频");

    const inbox = createSkillDraftInbox();
    expect(inbox.offer(parsed!.skillId)).toBe("accepted");
    expect(inbox.offer("unknown-nonexistent-skill")).toBe("unknown");

    // Renderer pulls the draft once via takeSkillDraft IPC bridge and populates Home composer.
    const applied: Array<{ skillId: string; prompt: string }> = [];
    const takeSkillDraft = vi.fn(async () => inbox.take() ?? null);

    expect(await consumePendingSkillDraft(takeSkillDraft, draft => applied.push(draft))).toBe(true);
    expect(applied).toEqual([{ skillId: "openkino-video-report", prompt: prompt! }]);

    // Subsequent poll sees an empty inbox and does not hijack the current view.
    expect(await consumePendingSkillDraft(takeSkillDraft, draft => applied.push(draft))).toBe(false);
    expect(applied).toHaveLength(1);
  });

  it("preserves cold-start SkillDraft across React StrictMode mount -> cleanup -> remount when IPC resolves after cleanup", async () => {
    const inbox = createSkillDraftInbox();
    expect(inbox.offer("openkino-video-report")).toBe("accepted");

    let resolveIpc!: (value: SkillDraft | null) => void;
    const takeSkillDraft = vi.fn(
      () =>
        new Promise<SkillDraft | null>(resolve => {
          resolveIpc = resolve;
        }),
    );

    // Mount 1 starts destructive takeSkillDraft(), then StrictMode cleans up before IPC resolves.
    let active1 = true;
    const applied1: SkillDraft[] = [];
    const p1 = consumePendingSkillDraft(
      takeSkillDraft,
      draft => applied1.push(draft),
      () => active1,
    );
    active1 = false;

    // Mount 2 mounts while Mount 1's takeSkillDraft() is still in flight.
    const active2 = true;
    const applied2: SkillDraft[] = [];
    const p2 = consumePendingSkillDraft(
      takeSkillDraft,
      draft => applied2.push(draft),
      () => active2,
    );

    // Main-process inbox drains once and resolves.
    resolveIpc(inbox.take() ?? null);
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(takeSkillDraft).toHaveBeenCalledTimes(1);
    expect(r1).toBe(false);
    expect(applied1).toEqual([]);
    expect(r2).toBe(true);
    expect(applied2).toHaveLength(1);
    expect(applied2[0]!.skillId).toBe("openkino-video-report");

    // Buffer is cleared after consumption; subsequent polls receive nothing.
    const emptyTake = vi.fn(async () => inbox.take() ?? null);
    expect(
      await consumePendingSkillDraft(
        emptyTake,
        draft => applied2.push(draft),
        () => active2,
      ),
    ).toBe(false);
    expect(applied2).toHaveLength(1);
  });

  it("buffers a resolved cold-start SkillDraft if IPC settles between StrictMode cleanup and second mount", async () => {
    const inbox = createSkillDraftInbox();
    expect(inbox.offer("openkino-video-report")).toBe("accepted");
    const takeSkillDraft = vi.fn(async () => inbox.take() ?? null);

    // Mount 1 cleans up before awaiting result; IPC resolves while unmounted.
    let active1 = true;
    const applied1: SkillDraft[] = [];
    const p1 = consumePendingSkillDraft(
      takeSkillDraft,
      draft => applied1.push(draft),
      () => active1,
    );
    active1 = false;
    expect(await p1).toBe(false);
    expect(applied1).toEqual([]);
    expect(takeSkillDraft).toHaveBeenCalledTimes(1);

    // Mount 2 mounts afterward and consumes the buffered draft without calling takeSkillDraft again.
    const applied2: SkillDraft[] = [];
    expect(
      await consumePendingSkillDraft(
        takeSkillDraft,
        draft => applied2.push(draft),
        () => true,
      ),
    ).toBe(true);
    expect(takeSkillDraft).toHaveBeenCalledTimes(1);
    expect(applied2).toHaveLength(1);
    expect(applied2[0]!.skillId).toBe("openkino-video-report");

    // Buffer is empty now.
    expect(
      await consumePendingSkillDraft(
        takeSkillDraft,
        draft => applied2.push(draft),
        () => true,
      ),
    ).toBe(false);
    expect(applied2).toHaveLength(1);
  });

  it("bundles skills/openkino-video-report/SKILL.md with required scenarios and compliance rules", async () => {
    const skillPath = path.resolve("skills/openkino-video-report/SKILL.md");
    const content = await readFile(skillPath, "utf8");
    expect(content).toContain("name: openkino-video-report");
    expect(content).toContain("AI 表情与语气波动分析 · 仅供娱乐参考，不构成事实判断");
    expect(content).toContain("canvas_transcription");
    expect(content).toContain("canvas_video_overview");
    expect(content).toContain("canvas_video_inspect");
    expect(content).toContain("canvas_run_steps");
    expect(content).toContain("render_webpage_video");
    expect(content).toContain("canvas_share_webpage");
  });

  it("registers openkino-video-report in skills/registry.json and loads via CreativeSkills without losing the tailored video-drop draft", async () => {
    const entry = registry.skills.find(skill => skill.id === "openkino-video-report");
    expect(entry).toMatchObject({
      id: "openkino-video-report",
      title: "视频分析网页报告",
      dependencies: ["openkino-canvas"],
      references: [],
      resources: [],
    });

    const loaded = await new CreativeSkills(path.resolve("skills")).load("openkino-video-report");
    expect(loaded.id).toBe("openkino-video-report");
    expect(loaded.files[0]?.path).toBe("SKILL.md");
    expect(loaded.files[0]?.content).toContain("canvas_share_webpage");

    const prompt = skillDraftPrompt("openkino-video-report");
    expect(prompt).toContain("逐字稿");
    expect(prompt).toContain("9:16 竖屏短视频");
  });
});
