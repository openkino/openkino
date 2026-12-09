// Adapted from Orca. Copyright (c) 2026 Lovecast Inc. MIT; see third_party/orca/LICENSE.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BrowserImportSource } from "../../../../../packages/shared/ipc/types";

export const browsers = [
  { browser: "chrome", label: "Google Chrome", root: "Google/Chrome", service: "Chrome Safe Storage", account: "Chrome" },
  { browser: "edge", label: "Microsoft Edge", root: "Microsoft Edge", service: "Microsoft Edge Safe Storage", account: "Microsoft Edge" },
  { browser: "arc", label: "Arc", root: "Arc/User Data", service: "Arc Safe Storage", account: "Arc" },
  { browser: "chromium", label: "Brave", root: "BraveSoftware/Brave-Browser", service: "Brave Safe Storage", account: "Brave" },
  { browser: "comet", label: "Comet", root: "Comet", service: "Comet Safe Storage", account: "Comet" },
  { browser: "helium", label: "Helium", root: "net.imput.helium", service: "Helium Storage Key", account: "Helium" },
  { browser: "vivaldi", label: "Vivaldi", root: "Vivaldi", service: "Vivaldi Safe Storage", account: "Vivaldi" },
];

export function safeDirectory(directory: string): boolean {
  return directory.length > 0 && directory !== "." && !directory.includes("\0") && !directory.includes("/") && !directory.includes("\\") && !directory.includes("..");
}

export function rootPath(root: string, home = homedir()): string {
  return join(home, "Library", "Application Support", root);
}

export function cookiesPath(root: string, directory: string): string | undefined {
  const profile = join(root, directory);
  return [join(profile, "Network", "Cookies"), join(profile, "Cookies")].find(existsSync);
}

export async function detectBrowserImportSources(home = homedir()): Promise<BrowserImportSource[]> {
  const sources: BrowserImportSource[] = [];
  for (const browser of browsers) {
    const root = rootPath(browser.root, home);
    if (!existsSync(root)) continue;
    const statePath = join(root, "Local State");
    const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : undefined;
    const cache = state?.profile?.info_cache;
    const entries: [string, unknown][] = cache && Object.keys(cache).length ? Object.entries(cache) : [["Default", { name: "Default" }]];
    const profiles = entries.flatMap(([directory, info]) => {
      if (!safeDirectory(directory) || !cookiesPath(root, directory)) return [];
      const name = (info as { name?: string }).name ?? directory;
      return [{ directory, name }];
    });
    if (profiles.length) sources.push({ browser: browser.browser, label: browser.label, profiles });
  }
  return sources;
}
