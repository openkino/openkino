import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { CanvasAgentTools, callPublicCanvasTool, publicCanvasToolCatalog } from "../apps/desktop/main/agent/canvas-agent-tools";
import { blenderPluginStatus, installBlenderPlugin, openBlenderApp } from "../apps/desktop/main/agent/blender-live";
import { CreativeSkills } from "../apps/desktop/main/agent/creative-skills";
import { desktopControlTools } from "../apps/desktop/main/agent/desktop-control";
import { ProjectStore } from "../apps/desktop/main/canvas/storage";
import { defaultCanvasGrant } from "../packages/shared/domain/canvas-agent";
import { defaultConfig } from "../packages/shared/domain/domain";
import { creativeSkillsGuidance } from "../packages/shared/domain/creative-skills";

// The packaged binary lives alongside main.cjs. Only substitute that build artifact.
vi.mock("node:fs", async original => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, readFileSync: (file: string, encoding: BufferEncoding) =>
    file === resolve("apps/desktop/main/agent/openkino_live.zip") ? Buffer.from("test archive") : fs.readFileSync(file, encoding) };
});

async function host() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "openkino-blender-")));
  const store = new ProjectStore(root);
  const { id: projectId } = await store.create("Blender");
  const grant = defaultCanvasGrant(projectId);
  const workspace = join(root, "agent", "projects", projectId);
  const dir = join(workspace, "blender");
  const sessionId = randomUUID();
  onTestFinished(() => rmSync(root, { recursive: true }));
  function bind(access: "edit" | "read" = "edit", cwd = workspace) {
    const tools = new CanvasAgentTools({
      store, receiptRoot: join(root, "receipts"), getCanvasGrant: () => grant,
      imageDefaults: () => defaultConfig("image"), generate: async () => { throw Error("Unexpected generation"); },
    });
    const bound = tools.bind({ id: "artist", cwd, canvasContext: { projectId, access, selectedNodeIds: [], grant } },
      { approve: async () => { throw Error("Unexpected approval"); } }, new AbortController().signal);
    onTestFinished(() => { bound.dispose(); tools.disposeQueries(); });
    return async (args: object, signal?: AbortSignal) => {
      const result = await callPublicCanvasTool(bound, "canvas_blender", args, signal);
      const block = result.content[0];
      if (block.type !== "text") throw Error("Expected JSON");
      return JSON.parse(block.text);
    };
  }
  function connect() {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "session.json"), JSON.stringify({ projectId, sessionId }));
  }
  const requests = () => readdirSync(dir).filter(f => /^request-.*\.json$/.test(f));
  async function request() {
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    const path = join(dir, requests()[0]);
    const data = JSON.parse(readFileSync(path, "utf8"));
    expect(path).toBe(join(dir, `request-${data.id}.json`));
    expect(data).toMatchObject({ sessionId, projectId });
    expect(data.expiresAt - Date.now()).toBeGreaterThan(28000);
    return { data, respond(answer: object) {
      renameSync(path, join(dir, ".claimed-" + data.id));
      writeFileSync(join(dir, `response-${data.id}.json`), JSON.stringify(answer));
    } };
  }
  return { root, projectId, sessionId, dir, workspace, grant, bind, connect, requests, request };
}

const inspect = { action: "inspect", operationId: "look-1" };
const edit = { action: "edit_selected", operationId: "turn-1", stateToken: "a".repeat(64), rotationEuler: [0, 0, 1] };

it("requires edit access even for inspect and rejects unbound arguments before touching the workspace", async () => {
  const { bind, dir } = await host();
  expect(await bind("read")(inspect)).toMatchObject({ code: "PERMISSION_DENIED", committed: false });
  const call = bind();
  for (const input of [{ action: "inspect" }, { action: "snapshot", operationId: "missing-session" },
    { ...inspect, path: "/tmp" }, { ...edit, script: "pass" },
    { ...edit, rotationEuler: [1] }, { ...edit, color: [0, 1, 2, 1] }, { ...edit, stateToken: "stale" }])
    expect(await call(input)).toMatchObject({ code: "INVALID_INPUT" });
  expect(existsSync(dir)).toBe(false);
});

it("prepares only the bound external workspace and refuses a linked internal transport directory", async () => {
  const { bind, root, projectId, workspace, dir } = await host();
  const external = bind("edit", root);
  const prepared = await external({ action: "prepare", operationId: "prepare-external" });
  const expected = join(root, "agent", "projects", createHash("sha256").update(projectId).digest("hex"), "workspace", "blender");
  expect(prepared.configPath).toBe(join(expected, "openkino-blender.json"));
  expect(JSON.parse(readFileSync(prepared.configPath, "utf8"))).toEqual({ protocol: 1, projectId });
  expect(readFileSync(prepared.zipPath, "utf8")).toBe("test archive");
  // Older extension ZIP in an existing workspace is atomically refreshed on prepare.
  writeFileSync(prepared.zipPath, "older archive");
  const upgraded = await external({ action: "prepare", operationId: "prepare-upgrade" });
  expect(upgraded.zipPath).toBe(prepared.zipPath);
  expect(readFileSync(prepared.zipPath, "utf8")).toBe("test archive");
  mkdirSync(workspace, { recursive: true });
  symlinkSync(expected, dir, "dir");
  expect(await bind()({ action: "prepare", operationId: "linked" })).toMatchObject({ code: "WORKSPACE_CONFLICT", committed: false });
});

it("publishes one flat edit and reuses its durable receipt after rebuilding the host", async () => {
  const { bind, connect, request, requests, sessionId } = await host();
  connect();
  const call = bind();
  const pending = call(edit), concurrent = call(edit);
  const { data, respond } = await request();
  expect(data).toMatchObject({ action: edit.action, rotationEuler: edit.rotationEuler, stateToken: edit.stateToken });
  expect(data).not.toHaveProperty("operationId");
  const result = { sessionId, scene: "Scene", frame: 1, mode: "OBJECT", filepath: "", isDirty: true,
    active: "Cube", selected: ["Cube"], targets: [{ name: "Cube" }], stateToken: "b".repeat(64) };
  respond({ ok: true, result });
  expect(await pending).toMatchObject(result);
  expect(await concurrent).toMatchObject({ replayed: true, state: "completed" });
  expect(await bind()(edit)).toMatchObject({ replayed: true, state: "completed", result });
  expect(await call({ ...edit, scale: [2, 2, 2] })).toHaveProperty("message", "operationId 已被其他参数使用");
  expect(requests()).toEqual([]);
});

it("preserves explicit rejections, pins snapshot sessionId, and keeps unconfirmed commits uncertain across bindings", async () => {
  const { bind, connect, request, requests, sessionId } = await host();
  connect();
  const call = bind();
  const stale = call(edit);
  (await request()).respond({ ok: false, code: "STALE_STATE", message: "Selection changed", committed: false });
  expect(await stale).toMatchObject({ code: "STALE_STATE", committed: false });
  expect(await bind()(edit)).toMatchObject({ state: "failed", code: "STALE_STATE", outcome: "not_committed" });
  expect(await call({ action: "snapshot", operationId: "wrong-session", sessionId: randomUUID() })).toMatchObject({ code: "STALE_SESSION", committed: false });
  expect(requests()).toEqual([]);
  const snapshot = { action: "snapshot", operationId: "copy", sessionId };
  const pending = call(snapshot);
  (await request()).respond({ ok: false, code: "INTERNAL_ERROR", message: "save failed", committed: null });
  expect(await pending).toMatchObject({ code: "UNCERTAIN_OPERATION", committed: null, message: "save failed" });
  expect(await bind()(snapshot)).toMatchObject({ replayed: true, state: "uncertain" });
});

it("withdraws unclaimed requests on cancellation and grant revision changes", async () => {
  const { bind, connect, request, requests, grant } = await host();
  connect();
  const call = bind(), controller = new AbortController();
  const pending = call(inspect, controller.signal);
  await request();
  controller.abort();
  expect(await pending).toMatchObject({ code: "UNCERTAIN_OPERATION" });
  expect(requests()).toEqual([]);
  const changed = call(edit);
  await request();
  grant.revision++;
  expect(await changed).toMatchObject({ code: "UNCERTAIN_OPERATION" });
  expect(requests()).toEqual([]);
});

it("exposes the same Blender tool to both MCP clients and loads the registered Skill and offline recipe", async () => {
  const external = desktopControlTools({ implicit: false, agentChats: false, desktopLanguage: false, openView: false });
  for (const catalog of [publicCanvasToolCatalog(), external]) {
    const tool = catalog.find(t => t.name === "canvas_blender")!;
    expect(tool.inputSchema.required).toEqual(expect.arrayContaining(["operationId", "action"]));
    expect(tool._meta?.["anthropic/searchHint"]).toContain("选中物体");
  }
  expect(creativeSkillsGuidance).toContain("openkino-blender");
  const skills = new CreativeSkills(resolve("skills"));
  expect((await skills.load("openkino-blender")).files[0].content).toContain("canvas_blender");
  expect((await skills.load("openkino-blender", ["references/offline.md"])).files[0].content).toContain("--disable-autoexec");
});

it("detects Blender 5.3+, installs OpenKino Live via official CLI, and rejects older versions", async () => {
  const { root } = await host();
  let installed = false;
  const calls: string[][] = [];
  const exec = async (_file: string, args: string[]) => {
    calls.push(args);
    if (args[0] === "--version") return { stdout: "Blender 5.3.1\n\tbuild date: 2026-12-08\n", stderr: "" };
    if (args.includes("list")) {
      return { stdout: installed ? 'Repository: "User Default" (id=user_default)\n  openkino_live [installed]: "OpenKino Live"\n' : 'Repository: "User Default" (id=user_default)\n', stderr: "" };
    }
    if (args.includes("install-file")) {
      installed = true;
      return { stdout: 'STATUS Installed "openkino_live"\n', stderr: "" };
    }
    throw Error(`Unexpected args: ${args.join(" ")}`);
  };
  const before = await blenderPluginStatus(root, { candidates: ["/mock/blender"], exec });
  expect(before).toMatchObject({ blenderPath: "/mock/blender", blenderVersion: "5.3.1", supported: true, installed: false, minVersion: "5.3.0" });
  expect(readFileSync(before.zipPath, "utf8")).toBe("test archive");

  const after = await installBlenderPlugin(root, { candidates: ["/mock/blender"], exec });
  expect(after).toMatchObject({ supported: true, installed: true, blenderVersion: "5.3.1" });
  expect(calls).toContainEqual(["--offline-mode", "--command", "extension", "install-file", "-r", "user_default", "-e", before.zipPath]);

  const launched: Array<[string, string[]]> = [];
  await openBlenderApp(root, {
    platform: "darwin",
    candidates: ["/Applications/Blender.app/Contents/MacOS/Blender"],
    exec,
    launch: (file, args) => launched.push([file, args]),
  });
  expect(launched).toEqual([["/usr/bin/open", ["-a", "/Applications/Blender.app"]]]);

  const oldExec = async () => ({ stdout: "Blender 4.2.3 LTS\n", stderr: "" });
  const old = await blenderPluginStatus(root, { candidates: ["/old/blender"], exec: oldExec });
  expect(old).toMatchObject({ blenderVersion: "4.2.3", supported: false, installed: false });
  await expect(installBlenderPlugin(root, { candidates: ["/old/blender"], exec: oldExec })).rejects.toThrow("5.3.0+");
});
