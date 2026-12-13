import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { z } from "zod";
import { notCommitted } from "../../../../packages/shared/ipc/agent-tool-errors";
import type { BlenderPluginStatus } from "../../../../packages/shared/ipc/types";

const execFileAsync = promisify(execFile);
const BLENDER_MIN_VERSION = "5.3.0";

const vector = z.array(z.number()).length(3);
const stateToken = z.string().regex(/^[a-f0-9]{64}$/);

export function blenderSchema(operationId: z.ZodString) {
  return z.discriminatedUnion("action", [
    z.strictObject({ operationId, action: z.literal("prepare") }),
    z.strictObject({ operationId, action: z.literal("inspect") }),
    z.strictObject({ operationId, action: z.literal("snapshot"), sessionId: z.uuid() }),
    z.strictObject({
      operationId, action: z.literal("edit_selected"), stateToken,
      location: vector.optional(), rotationEuler: vector.optional(), scale: vector.optional(),
      color: z.array(z.number().min(0).max(1)).length(4).optional(),
    }).refine(a => a.location || a.rotationEuler || a.scale || a.color, "Specify a transform or color"),
  ]);
}

const session = z.strictObject({ sessionId: z.uuid(), projectId: z.string() });
const inspection = z.strictObject({
  sessionId: z.uuid(), scene: z.string(), frame: z.int(), mode: z.string(), filepath: z.string(),
  isDirty: z.boolean(), active: z.string().nullable(), selected: z.array(z.string()),
  targets: z.array(z.record(z.string(), z.unknown())), stateToken,
});
const response = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), result: z.union([inspection, z.strictObject({ sessionId: z.uuid(), snapshotPath: z.string() })]) }),
  z.strictObject({ ok: z.literal(false), code: z.string().min(1), message: z.string(), committed: z.literal(false).nullable() }),
]);

export class BlenderRejection extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function reject(code: string, message: string): never {
  throw notCommitted(new BlenderRejection(code, message));
}

// Create one component at a time so even a pre-existing workspace link is never traversed.
function transportDirectory(dataRoot: string, workspace: string, prepare: boolean) {
  let dir = realpathSync(dataRoot);
  for (const part of relative(dataRoot, join(workspace, "blender")).split(sep)) {
    dir = join(dir, part);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) reject("WORKSPACE_CONFLICT", `Expected a directory: ${dir}`);
    if (!stat) {
      if (!prepare) reject("NOT_CONNECTED", "Run prepare and connect OpenKino Live in Blender.");
      mkdirSync(dir, { mode: 0o700 });
    }
  }
  return dir;
}

function readJson(file: string) {
  if (!lstatSync(file).isFile()) throw Error(`Expected a regular file: ${file}`);
  return JSON.parse(readFileSync(file, "utf8"));
}

// Linking a finished file is atomic and fails if another writer already owns the name.
function publish(file: string, data: Buffer | string) {
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
  try { linkSync(temp, file); } finally { unlinkSync(temp); }
}

function replaceRegularFile(file: string, data: Buffer) {
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
  try { renameSync(temp, file); } catch (error) { unlinkSync(temp); throw error; }
}

export async function blenderLive(dataRoot: string, workspace: string, projectId: string,
  { operationId, ...command }: z.infer<ReturnType<typeof blenderSchema>>, signal: AbortSignal, check: () => void) {
  check();
  const root = transportDirectory(dataRoot, workspace, command.action === "prepare");
  const configPath = join(root, "openkino-blender.json");
  if (command.action === "prepare") {
    const zipPath = join(root, "openkino_live.zip");
    const zipBytes = readFileSync(join(__dirname, "openkino_live.zip"));
    const configBytes = Buffer.from(JSON.stringify({ protocol: 1, projectId }));
    const configStat = lstatSync(configPath, { throwIfNoEntry: false });
    if (configStat && (!configStat.isFile() || !readFileSync(configPath).equals(configBytes)))
      reject("WORKSPACE_CONFLICT", `Conflicting file: ${configPath}`);
    const zipStat = lstatSync(zipPath, { throwIfNoEntry: false });
    if (zipStat && !zipStat.isFile())
      reject("WORKSPACE_CONFLICT", `Conflicting file: ${zipPath}`);
    if (!configStat) publish(configPath, configBytes);
    if (!zipStat) publish(zipPath, zipBytes);
    else if (!readFileSync(zipPath).equals(zipBytes)) replaceRegularFile(zipPath, zipBytes);
    return { operationId, projectId, configPath, zipPath };
  }

  const sessionPath = join(root, "session.json");
  if (!lstatSync(sessionPath, { throwIfNoEntry: false })) reject("NOT_CONNECTED", "Connect OpenKino Live in Blender.");
  const live = session.parse(readJson(sessionPath));
  if (live.projectId !== projectId) reject("STALE_SESSION", "Blender is connected to another project.");
  if ("sessionId" in command && live.sessionId !== command.sessionId)
    reject("STALE_SESSION", "Blender session changed; inspect again before taking a snapshot.");
  const id = randomUUID(), expiresAt = Date.now() + 30_000;
  const request = join(root, `request-${id}.json`), reply = join(root, `response-${id}.json`);
  const assertRoot = () => {
    if (realpathSync(root) !== root) throw Error("Blender transport directory changed");
  };
  check();
  publish(request, JSON.stringify({ id, sessionId: live.sessionId, projectId, expiresAt, ...command }));
  try {
    for (;;) {
      check();
      assertRoot();
      if (Date.now() >= expiresAt) throw Error("Blender response timed out after 30 seconds");
      if (lstatSync(reply, { throwIfNoEntry: false })) break;
      await delay(100, undefined, { signal });
    }
    const answer = response.parse(readJson(reply));
    unlinkSync(reply);
    if (!answer.ok) {
      if (answer.committed === false) reject(answer.code, answer.message);
      throw Error(answer.message);
    }
    const current = session.parse(readJson(sessionPath));
    const result = answer.result;
    if (current.projectId !== projectId || current.sessionId !== live.sessionId || result.sessionId !== live.sessionId)
      throw Error("Blender session changed during the request");
    if ("snapshotPath" in result) {
      const path = join(root, `snapshot-${id}.blend`);
      if (command.action !== "snapshot" || result.snapshotPath !== path || !lstatSync(path).isFile())
        throw Error("Unexpected Blender snapshot");
    } else if (command.action === "snapshot") throw Error("Missing Blender snapshot");
    return { operationId, projectId, ...result };
  } finally {
    assertRoot();
    rmSync(request, { force: true }); // The extension atomically renames claimed requests.
  }
}

export interface BlenderPluginDeps {
  platform?: NodeJS.Platform;
  candidates?: string[];
  exec?: (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;
  launch?: (file: string, args: string[]) => void;
}

function defaultBlenderCandidates(platform: NodeJS.Platform): string[] {
  if (platform === "darwin") {
    return [
      "/Applications/Blender.app/Contents/MacOS/Blender",
      join(homedir(), "Applications", "Blender.app", "Contents", "MacOS", "Blender"),
      "blender",
    ];
  }
  if (platform === "win32") {
    const out: string[] = [];
    const base = join(process.env.ProgramFiles || "C:\\Program Files", "Blender Foundation");
    const stat = lstatSync(base, { throwIfNoEntry: false });
    if (stat?.isDirectory()) {
      for (const entry of readdirSync(base).sort().reverse()) {
        out.push(join(base, entry, "blender.exe"));
      }
    }
    out.push("blender.exe", "blender");
    return out;
  }
  return ["blender"];
}

function parseBlenderVersion(stdout: string): { version: string; supported: boolean } | null {
  const match = stdout.match(/(?:Blender\s+)?(\d+)\.(\d+)(?:\.(\d+))?/i);
  if (!match) return null;
  const major = Number(match[1]), minor = Number(match[2]), patch = Number(match[3] ?? "0");
  return {
    version: `${major}.${minor}.${patch}`,
    supported: major > 5 || (major === 5 && minor >= 3),
  };
}

function readMacBundleVersion(candidate: string): { version: string; supported: boolean } | null {
  const appMatch = candidate.match(/^(.+\.app)\/Contents\/MacOS\/[^/]+$/);
  if (!appMatch) return null;
  const plist = join(appMatch[1], "Contents", "Info.plist");
  if (!lstatSync(candidate, { throwIfNoEntry: false })?.isFile() || !lstatSync(plist, { throwIfNoEntry: false })?.isFile()) {
    return null;
  }
  const match = readFileSync(plist, "utf8").match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
  return match ? parseBlenderVersion(match[1].trim()) : null;
}

export function stageBlenderExtensionZip(dataRoot: string): string {
  const dir = join(realpathSync(dataRoot), "blender");
  const dirStat = lstatSync(dir, { throwIfNoEntry: false });
  if (dirStat && !dirStat.isDirectory()) reject("WORKSPACE_CONFLICT", `Expected a directory: ${dir}`);
  if (!dirStat) mkdirSync(dir, { mode: 0o700 });
  const zipPath = join(dir, "openkino_live.zip");
  const zipBytes = readFileSync(join(__dirname, "openkino_live.zip"));
  const stat = lstatSync(zipPath, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) reject("WORKSPACE_CONFLICT", `Conflicting file: ${zipPath}`);
  if (!stat) publish(zipPath, zipBytes);
  else if (!readFileSync(zipPath).equals(zipBytes)) replaceRegularFile(zipPath, zipBytes);
  return zipPath;
}

const defaultExec = (file: string, args: string[]) =>
  execFileAsync(file, args, { timeout: 20_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });

export async function blenderPluginStatus(dataRoot: string, deps: BlenderPluginDeps = {}): Promise<BlenderPluginStatus> {
  const zipPath = stageBlenderExtensionZip(dataRoot);
  const exec = deps.exec ?? defaultExec;
  const candidates = deps.candidates ?? defaultBlenderCandidates(deps.platform ?? process.platform);
  let fallback: { path: string; version: string } | null = null;
  for (const candidate of candidates) {
    let parsed = deps.exec ? null : readMacBundleVersion(candidate);
    if (!parsed) {
      let stdout = "";
      try {
        ({ stdout } = await exec(candidate, ["--version"]));
      } catch {
        continue;
      }
      parsed = parseBlenderVersion(stdout);
    }
    if (!parsed) continue;
    if (!parsed.supported) {
      fallback ??= { path: candidate, version: parsed.version };
      continue;
    }
    const list = await exec(candidate, ["--offline-mode", "--command", "extension", "list"]);
    const installed = /^\s*openkino_live\s+\[installed\]/m.test(list.stdout);
    return {
      blenderPath: candidate,
      blenderVersion: parsed.version,
      supported: true,
      installed,
      minVersion: BLENDER_MIN_VERSION,
      zipPath,
    };
  }
  return {
    blenderPath: fallback?.path ?? null,
    blenderVersion: fallback?.version ?? null,
    supported: false,
    installed: false,
    minVersion: BLENDER_MIN_VERSION,
    zipPath,
  };
}

export async function installBlenderPlugin(dataRoot: string, deps: BlenderPluginDeps = {}): Promise<BlenderPluginStatus> {
  const exec = deps.exec ?? defaultExec;
  const current = await blenderPluginStatus(dataRoot, deps);
  if (!current.blenderPath || !current.supported) {
    throw new Error(current.blenderVersion
      ? `Detected Blender ${current.blenderVersion}; OpenKino Live requires Blender ${BLENDER_MIN_VERSION}+.`
      : `Blender ${BLENDER_MIN_VERSION}+ was not found on this computer.`);
  }
  await exec(current.blenderPath, ["--offline-mode", "--command", "extension", "install-file", "-r", "user_default", "-e", current.zipPath]);
  const verified = await blenderPluginStatus(dataRoot, deps);
  if (!verified.installed) {
    throw new Error("Blender completed installation, but OpenKino Live was not listed as installed.");
  }
  return verified;
}

const defaultLaunch = (file: string, args: string[]) => {
  const child = spawn(file, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
};

export async function openBlenderApp(dataRoot: string, deps: BlenderPluginDeps = {}): Promise<void> {
  const platform = deps.platform ?? process.platform;
  const launch = deps.launch ?? defaultLaunch;
  const current = await blenderPluginStatus(dataRoot, deps);
  if (!current.blenderPath) {
    throw new Error(`Blender ${BLENDER_MIN_VERSION}+ was not found on this computer.`);
  }
  if (platform === "darwin") {
    const appMatch = current.blenderPath.match(/^(.+\.app)\/Contents\/MacOS\/[^/]+$/);
    if (appMatch) {
      launch("/usr/bin/open", ["-a", appMatch[1]]);
      return;
    }
  }
  launch(current.blenderPath, []);
}
