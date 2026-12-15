import { copyFile, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  readCreativeSkillContent,
  readCreativeSkillRegistry,
  readCreativeSkillSnapshot,
} from "./creative-skill-files.mjs";

export async function sealPackagedCreativeSkills(destination) {
  const { root, registry } = await readCreativeSkillRegistry(destination);
  const integrity = {};
  for (const skill of registry.skills) integrity[skill.id] = (await readCreativeSkillContent(root, skill)).contentHash;
  await writeFile(path.join(root, "integrity.json"), JSON.stringify(integrity, null, 2) + "\n");
  await Promise.all(registry.skills.map(skill => readCreativeSkillSnapshot(root, skill)));
}

export async function buildCreativeSkills(destination, source = path.resolve("skills")) {
  const { root, registry } = await readCreativeSkillRegistry(source);
  const integrity = {};
  const files = new Map();
  for (const skill of registry.skills) {
    const snapshot = await readCreativeSkillSnapshot(root, skill);
    for (const [file, bytes] of Object.entries(snapshot.files)) files.set(`${skill.id}/${file}`, bytes);
    integrity[skill.id] = snapshot.contentHash;
  }
  files.set("registry.json", JSON.stringify(registry, null, 2) + "\n");
  files.set("integrity.json", JSON.stringify(integrity, null, 2) + "\n");
  for (const file of ["LICENSE", "NOTICE"]) files.set(file, await readFile(path.join(root, file), "utf8"));
  for (const [file, text] of files) {
    await mkdir(path.dirname(path.join(destination, file)), { recursive: true });
    await writeFile(path.join(destination, file), text);
  }
  return { registry, integrity, files: [...files.keys()] };
}

/** Session-only plugins omit MCP: the built-in turn already owns its bridge. */
export async function buildCreativePlugin(
  destination,
  { source = path.resolve("skills"), host = "claude", launcher } = {},
) {
  if (!["claude", "codex"].includes(host)) throw new Error("Unsupported plugin host");
  const built = await buildCreativeSkills(path.join(destination, "skills"), source);
  const manifest = {
    name: "openkino",
    version: built.registry.pluginVersion,
    description: "OpenKino local creative workspace methods and validated canvas tools.",
    skills: "./skills/",
  };
  if (launcher) {
    if (!path.isAbsolute(launcher)) throw new Error("Profile launcher must be absolute");
    manifest.mcpServers = "./.mcp.json";
    await writeFile(
      path.join(destination, ".mcp.json"),
      JSON.stringify({ mcpServers: { openkino: { command: launcher, args: ["mcp"] } } }, null, 2) + "\n",
    );
  } else await rm(path.join(destination, ".mcp.json"), { force: true });
  // Adapted Skills ship with the license and modification notice they were adapted under.
  for (const file of ["LICENSE", "NOTICE"]) await copyFile(path.join(source, file), path.join(destination, file));
  const metadata = path.join(destination, host === "claude" ? ".claude-plugin" : ".codex-plugin");
  await mkdir(metadata, { recursive: true });
  await writeFile(path.join(metadata, "plugin.json"), JSON.stringify(manifest, null, 2) + "\n");
  return built;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // `npm run build:plugins -- --launcher <abs openkino-mcp> [--out <dir>]` writes both host plugins with the MCP connection.
  const args = process.argv.slice(2);
  const option = name => {
    const at = args.indexOf(`--${name}`);
    return at < 0 ? undefined : args[at + 1];
  };
  const launcher = option("launcher");
  // A bare path keeps the original contract: the skills destination, with plugins beside it.
  const positional = args.find((arg, at) => !arg.startsWith("--") && !args[at - 1]?.startsWith("--"));
  const destination = positional
    ? path.resolve(positional)
    : path.join(path.resolve(option("out") ?? "dist-electron"), "skills");
  const root = path.dirname(destination);
  const result = await buildCreativeSkills(destination);
  for (const host of ["claude", "codex"])
    await buildCreativePlugin(path.join(root, "plugins", host), { host, launcher });
  // `<out>/plugins` doubles as a local marketplace for both hosts (the same layout the app publishes per profile).
  const plugins = path.join(root, "plugins");
  const claudeCatalog = {
    name: "openkino-local",
    owner: { name: "OpenKino" },
    plugins: [
      { name: "openkino", source: "./claude", description: "OpenKino creative workflows and local canvas tools" },
    ],
  };
  const codexCatalog = {
    name: "openkino-local",
    interface: { displayName: "OpenKino local workspace" },
    plugins: [
      {
        name: "openkino",
        source: { source: "local", path: "./codex" },
        policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
        category: "Productivity",
      },
    ],
  };
  for (const [folder, catalog] of [
    [".claude-plugin", claudeCatalog],
    [".agents/plugins", codexCatalog],
  ]) {
    await mkdir(path.join(plugins, folder), { recursive: true });
    await writeFile(path.join(plugins, folder, "marketplace.json"), JSON.stringify(catalog, null, 2) + "\n");
  }
  console.log(
    JSON.stringify({
      destination,
      skills: result.registry.skills.length,
      resources: result.files.length,
      launcher: launcher ?? null,
    }),
  );
}
