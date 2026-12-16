import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const script = path.resolve("scripts/swap-prepared-directory.py");
const python = "/usr/bin/python3";

function swap(staging: string, destination: string) {
  try {
    execFileSync(python, [script, staging, destination], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    const stderr = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
    throw new Error(stderr.trim() || (error instanceof Error ? error.message : String(error)));
  }
}

function readMarker(directory: string) {
  return fs.readFileSync(path.join(directory, "marker.txt"), "utf8");
}

// The swap helper is a POSIX prepare-script dependency and hardcodes /usr/bin/python3.
describe.runIf(process.platform !== "win32")("swap-prepared-directory", () => {
  it("renames staging onto a missing destination", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-swap-"));
    const staging = path.join(root, "staging");
    const destination = path.join(root, "media");
    fs.mkdirSync(staging);
    fs.writeFileSync(path.join(staging, "marker.txt"), "new");
    try {
      swap(staging, destination);
      expect(fs.existsSync(staging)).toBe(false);
      expect(readMarker(destination)).toBe("new");
      fs.rmSync(staging, { recursive: true, force: true });
      expect(readMarker(destination)).toBe("new");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("leaves the previous destination at the staging path", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-swap-"));
    const staging = path.join(root, "build", "runtime-staging");
    const destination = path.join(root, "media");
    fs.mkdirSync(staging, { recursive: true });
    fs.mkdirSync(destination);
    fs.writeFileSync(path.join(staging, "marker.txt"), "new");
    fs.writeFileSync(path.join(destination, "marker.txt"), "old");
    try {
      swap(staging, destination);
      expect(readMarker(destination)).toBe("new");
      expect(readMarker(staging)).toBe("old");
      fs.rmSync(staging, { recursive: true, force: true });
      expect(readMarker(destination)).toBe("new");
      expect(fs.existsSync(staging)).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a symlink destination and a nested staging directory", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-swap-"));
    const staging = path.join(root, "staging");
    const target = path.join(root, "target");
    const destination = path.join(root, "media");
    fs.mkdirSync(staging);
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(staging, "marker.txt"), "new");
    fs.writeFileSync(path.join(target, "marker.txt"), "old");
    fs.symlinkSync(target, destination);
    const nested = path.join(target, "nested");
    fs.mkdirSync(nested);
    try {
      expect(() => swap(staging, destination)).toThrow(/must be a real directory/);
      expect(readMarker(staging)).toBe("new");
      expect(readMarker(target)).toBe("old");
      expect(fs.lstatSync(destination).isSymbolicLink()).toBe(true);
      expect(() => swap(nested, target)).toThrow(/separate directories/);
      expect(fs.existsSync(nested)).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("is the helper invoked by the media and ASR prepare scripts", () => {
    const media = fs.readFileSync("scripts/prepare/prepare-media-runtime.mjs", "utf8");
    const asr = fs.readFileSync("scripts/prepare/prepare-local-asr.mjs", "utf8");
    expect(media).toContain("scripts/swap-prepared-directory.py");
    expect(asr).toContain("scripts/swap-prepared-directory.py");
    expect(fs.existsSync(script)).toBe(true);
  });
});
