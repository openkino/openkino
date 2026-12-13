import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SettingsStore } from "../apps/desktop/main/generation/providers";
import { LocalAsrModels } from "../apps/desktop/main/media/local-asr-model";
import { resolveDefaultAgentSelection } from "../packages/shared/ipc/agent-source-options";
import { configuredGeneration } from "../packages/shared/models/generation-ui";

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("default ASR, LLM, and Agent settings", () => {
  it("persists textModel, agentSource, and agentModel in SettingsStore and clears stale agentModel on source switch", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "openkino-defaults-settings-"));
    dirs.push(dir);
    const file = path.join(dir, "settings.json");

    const store = new SettingsStore(file);
    const initial = await store.load();
    expect(initial.textModel).toBe("local/codex/text");
    expect(initial.agentSource).toBe("cloud");

    const saved = await store.save({
      textModel: "local/claude/text",
      agentSource: "codex-local",
      agentModel: "gpt-5.4",
    });
    expect(saved.textModel).toBe("local/claude/text");
    expect(saved.agentSource).toBe("codex-local");
    expect(saved.agentModel).toBe("gpt-5.4");

    // Switching agentSource without passing agentModel drops the previous source's model ID.
    const switched = await store.save({ agentSource: "claude-local" });
    expect(switched.agentSource).toBe("claude-local");
    expect(switched.agentModel).toBeUndefined();

    // Reloading from disk preserves all saved defaults.
    const reloaded = await new SettingsStore(file).load();
    expect(reloaded.textModel).toBe("local/claude/text");
    expect(reloaded.agentSource).toBe("claude-local");
    expect(reloaded.agentModel).toBeUndefined();

    await expect(store.save({ textModel: "retired/nonexistent" })).rejects.toThrow();
    await expect(store.save({ agentSource: "invalid-source" as never })).rejects.toThrow();
  });

  it("applies settings.textModel in configuredGeneration('text', settings)", () => {
    const base = {
      provider: "openkino" as const,
      imageModel: "openkino/nano-banana-3",
      videoModel: "openkino/magi-2",
      audioModel: "openkino/suno",
    };
    expect(configuredGeneration("text", { ...base, textModel: "local/claude/text" })).toMatchObject({
      provider: "local_cli",
      model: "local/claude/text",
    });
    expect(configuredGeneration("text", { ...base, textModel: "local/antigravity/text" })).toMatchObject({
      provider: "local_cli",
      model: "local/antigravity/text",
    });
  });

  it("resolves default Agent source and model cleanly across cloud and local CLIs", () => {
    expect(resolveDefaultAgentSelection(undefined).source).toBe("cloud");
    expect(resolveDefaultAgentSelection({ agentSource: "claude-local", agentModel: "opus" })).toEqual({
      source: "claude-local",
      model: "opus",
    });
    expect(resolveDefaultAgentSelection({ agentSource: "codex-local" })).toEqual({
      source: "codex-local",
      model: "acp-auto",
    });
  });

  it("honors preferred large-v3-turbo in LocalAsrModels.resolve() even when bundled base exists", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "openkino-asr-pref-"));
    dirs.push(dir);
    const runtimeRoot = path.join(dir, "runtime");
    const dataRoot = path.join(dir, "data");
    await import("node:fs/promises").then(({ mkdir }) => mkdir(runtimeRoot, { recursive: true }));
    // Simulate bundled ggml-base.bin present in runtimeRoot
    await writeFile(path.join(runtimeRoot, "ggml-base.bin"), "bundled-base");

    const requestedUrls: string[] = [];
    const models = new LocalAsrModels({
      runtimeRoot,
      dataRoot,
      fetch: async (input) => {
        requestedUrls.push(String(input));
        throw new Error("stop-after-request-check");
      },
    });
    await models.command({ action: "prefer", model: "large-v3-turbo" });

    // Before the fix, resolve(undefined) silently fell back to bundled base instead of requesting large-v3-turbo.
    await expect(models.resolve(undefined)).rejects.toThrow("stop-after-request-check");
    expect(requestedUrls.some(url => url.includes("large-v3-turbo"))).toBe(true);
  });
});
