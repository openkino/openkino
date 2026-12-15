import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

export const hashSkillBytes = bytes => createHash("sha256").update(bytes).digest("hex");
export class CreativeSkillFileError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const fail = (code, message) => {
  throw new CreativeSkillFileError(code, message);
};
const mimeTypes = {
  js: ["text/javascript", "application/javascript"],
  mjs: ["text/javascript", "application/javascript"],
  css: ["text/css"],
  html: ["text/html"],
  json: ["application/json"],
  cube: ["text/plain", "application/x-cube"],
  png: ["image/png"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  webp: ["image/webp"],
  ttf: ["font/ttf"],
  otf: ["font/otf"],
  woff2: ["font/woff2"],
  txt: ["text/plain"],
};
const resourcePattern =
  /^(?:templates\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.(?:js|mjs|css|html|json)|presets\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.(?:json|cube)|reference\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.(?:png|jpg|jpeg|webp)|fonts\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.(?:ttf|otf|woff2|txt))$/;
export function registeredSkillFiles(skill) {
  return ["SKILL.md", ...skill.references, ...(skill.resources ?? []).map(resource => resource.path)];
}
export function validateCreativeSkillRegistry(registry) {
  if (
    registry?.schemaVersion !== 1 ||
    typeof registry.pluginVersion !== "string" ||
    typeof registry.toolContract !== "string" ||
    !Array.isArray(registry.skills)
  )
    fail("skill_registry_invalid", "Invalid Skill registry");
  const ids = new Set();
  for (const skill of registry.skills) {
    if (
      !/^[a-z0-9][a-z0-9-]{0,63}$/.test(skill.id) ||
      ids.has(skill.id) ||
      !/^\d+\.\d+\.\d+$/.test(skill.version) ||
      typeof skill.title !== "string" ||
      typeof skill.description !== "string" ||
      !Array.isArray(skill.references) ||
      !Array.isArray(skill.dependencies) ||
      (skill.resources !== undefined && !Array.isArray(skill.resources))
    )
      fail("skill_registry_invalid", "Invalid or duplicate Skill identity/manifest");
    ids.add(skill.id);
    if (skill.references.some(file => typeof file !== "string" || !/^references\/[a-z0-9-]+\.md$/.test(file)))
      fail("skill_registry_invalid", "Invalid registered reference");
    for (const resource of skill.resources ?? []) {
      if (
        typeof resource?.path !== "string" ||
        !resourcePattern.test(resource.path) ||
        resource.path.split("/").some(segment => [".", ".."].includes(segment)) ||
        typeof resource.role !== "string" ||
        !resource.role.trim()
      )
        fail("skill_registry_invalid", "Invalid registered resource path/role");
      const extension = resource.path.split(".").pop();
      if (!mimeTypes[extension]?.includes(resource.mime))
        fail("skill_registry_invalid", `Invalid MIME for ${resource.path}`);
    }
    const names = registeredSkillFiles(skill);
    if (new Set(names).size !== names.length) fail("skill_registry_invalid", "Duplicate registered resource");
  }
  for (const skill of registry.skills)
    for (const dependency of skill.dependencies)
      if (!ids.has(dependency)) fail("skill_registry_invalid", "Missing Skill dependency");
  return registry;
}
export async function readContainedSkillFile(root, relative) {
  const target = await realpath(path.join(root, relative));
  const rel = path.relative(root, target);
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || !(await stat(target)).isFile())
    fail("skill_path_denied", "Skill resource escaped its registered root or is not a file");
  return readFile(target);
}
export async function readCreativeSkillRegistry(source) {
  const root = await realpath(source);
  return {
    root,
    registry: validateCreativeSkillRegistry(
      JSON.parse((await readContainedSkillFile(root, "registry.json")).toString("utf8")),
    ),
  };
}
export async function readCreativeSkillContent(root, skill) {
  const skillRoot = await realpath(path.join(root, skill.id));
  if (skillRoot !== path.join(root, skill.id)) fail("skill_path_denied", "Skill directory escaped its registered root");
  const files = Object.fromEntries(
    await Promise.all(
      registeredSkillFiles(skill).map(async file => [file, await readContainedSkillFile(skillRoot, file)]),
    ),
  );
  const hashes = Object.fromEntries(Object.entries(files).map(([file, bytes]) => [file, hashSkillBytes(bytes)]));
  const contentHash = hashSkillBytes(
    JSON.stringify({ id: skill.id, version: skill.version, files: hashes, resources: skill.resources ?? [] }),
  );
  return { skill, files, hashes, contentHash };
}
export async function readCreativeSkillSnapshot(root, skill) {
  const snapshot = await readCreativeSkillContent(root, skill);
  let integrity;
  try {
    integrity = JSON.parse((await readContainedSkillFile(root, "integrity.json")).toString("utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (
    integrity !== undefined &&
    (!integrity ||
      typeof integrity !== "object" ||
      Array.isArray(integrity) ||
      integrity[skill.id] !== snapshot.contentHash)
  )
    fail("skill_integrity_mismatch", "Skill files differ from their bundled snapshot; repair this application build");
  const text = snapshot.files["SKILL.md"].toString("utf8");
  if (!text.startsWith(`---\nname: ${skill.id}\n`) || !text.includes("\ndescription:"))
    fail("skill_registry_invalid", "Skill frontmatter does not match registry");
  return snapshot;
}
