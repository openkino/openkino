import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { CreativeSkills } from "./creative-skills";

/** Which skill directories in a root OpenKino wrote, by content hash: only those are ever replaced or removed. */
export const SKILL_MANIFEST = ".openkino-desktop-skills.json";
type Manifest = { schemaVersion: 1; skills: Record<string, string> };
export type SkillFiles = Record<string, Record<string, Buffer>>;

const skillHash = (files: Record<string, Buffer>) => {
  const hash = createHash("sha256");
  for (const [file, bytes] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b)))
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  return hash.digest("hex");
};

async function readTree(directory: string, prefix = ""): Promise<Record<string, Buffer>> {
  const files: Record<string, Buffer> = {};
  const currentDir = prefix ? path.join(directory, ...prefix.split("/")) : directory;
  for (const entry of await readdir(currentDir, { withFileTypes: true })) {
    // Always use forward-slash keys so hashes match openkinoSkillFiles() on Windows too.
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(files, await readTree(directory, relative));
    else if (entry.isFile()) files[relative] = await readFile(path.join(currentDir, entry.name));
  }
  return files;
}

const exists = (directory: string) =>
  readdir(directory).then(
    () => true,
    error => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );

let bundled: Promise<SkillFiles> | undefined;
/** The bundled skills, read once per app run. */
export const bundledSkillFiles = () => (bundled ??= openkinoSkillFiles());

/** OpenKino's skills as one directory per skill id, from the bundled registry. */
export async function openkinoSkillFiles(source?: string): Promise<SkillFiles> {
  const { registry, resources } = await new CreativeSkills(source).bundle();
  const skills: SkillFiles = {};
  for (const skill of registry.skills) skills[skill.id] = {};
  for (const [file, bytes] of Object.entries(resources)) {
    const [id, ...rest] = file.split("/");
    if (skills[id!] && rest.length) skills[id!]![rest.join("/")] = bytes;
  }
  return skills;
}

/**
 * Brings `root` (an agent's skills directory) to exactly these skills: real copies, one directory per skill,
 * recorded with their hash in SKILL_MANIFEST. A skill already current is left alone; one OpenKino wrote and nobody changed is replaced
 * or, gone from OpenKino, removed. A directory OpenKino did not write, or one the user edited, is never touched.
 */
const syncQueueByRoot = new Map<string, Promise<unknown>>();

export function syncSkills(root: string, skills: SkillFiles) {
  const key = path.resolve(root);
  const previous = syncQueueByRoot.get(key) ?? Promise.resolve();
  const run = previous.then(() => syncSkillsSerial(root, skills));
  const queueEntry = run.then(
    () => undefined,
    () => undefined,
  );
  syncQueueByRoot.set(key, queueEntry);
  void queueEntry.then(() => {
    if (syncQueueByRoot.get(key) === queueEntry) syncQueueByRoot.delete(key);
  });
  return run;
}

async function syncSkillsSerial(root: string, skills: SkillFiles) {
  await mkdir(root, { recursive: true });
  const manifestPath = path.join(root, SKILL_MANIFEST);
  const old: Manifest = await readFile(manifestPath, "utf8").then(
    text => JSON.parse(text),
    error => {
      if (error.code === "ENOENT") return { schemaVersion: 1, skills: {} };
      throw error;
    },
  );
  const next: Manifest = { schemaVersion: 1, skills: {} };
  const ownedUnchanged = async (id: string) =>
    old.skills[id] !== undefined && skillHash(await readTree(path.join(root, id))) === old.skills[id];
  const written: string[] = [];
  for (const [id, files] of Object.entries(skills)) {
    const hash = skillHash(files),
      directory = path.join(root, id);
    if (await exists(directory)) {
      if (old.skills[id] === hash && (await ownedUnchanged(id))) {
        next.skills[id] = hash;
        continue;
      }
      if (!(await ownedUnchanged(id))) {
        // Pause overwriting user-edited managed skills without forgetting ownership, so restoring the original bytes re-enables upgrades.
        if (old.skills[id] !== undefined) next.skills[id] = old.skills[id];
        continue;
      }
    }
    const temporary = path.join(root, `.${id}.openkino-${process.pid}-${randomBytes(4).toString("hex")}.tmp`);
    await rm(temporary, { recursive: true, force: true });
    for (const [file, bytes] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(temporary, file)), { recursive: true });
      await writeFile(path.join(temporary, file), bytes);
    }
    await rm(directory, { recursive: true, force: true });
    await rename(temporary, directory);
    next.skills[id] = hash;
    written.push(id);
  }
  const removed: string[] = [];
  for (const id of Object.keys(old.skills)) {
    if (skills[id] || !(await exists(path.join(root, id)))) continue;
    if (await ownedUnchanged(id)) {
      await rm(path.join(root, id), { recursive: true });
      removed.push(id);
    } else next.skills[id] = old.skills[id];
  }
  await writeFile(manifestPath, JSON.stringify(next, null, 2) + "\n");
  return { written, removed };
}

/** The user-level skill directories OpenKino installs into: Codex (and other agents) read ~/.agents/skills, Claude Code its config dir, Antigravity ~/.gemini/config/skills. */
export const userSkillRoots = (env: NodeJS.ProcessEnv = process.env, home = homedir()) => [
  path.join(home, ".agents", "skills"),
  path.join(env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude"), "skills"),
  path.join(home, ".gemini", "config", "skills"),
];
