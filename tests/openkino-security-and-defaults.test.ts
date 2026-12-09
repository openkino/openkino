import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redactFeedbackText } from "../apps/desktop/main/app/feedback-bundle";
import { LocalCipher, type KeyProtector } from "../apps/desktop/main/app/local-cipher";
import { openDesktopLanguage } from "../apps/desktop/main/app/desktop-language";

describe("OpenKino security & English defaults", () => {
  it("redacts local home paths and credentials from diagnostic logs", () => {
    const sample = [
      "Opened /Users/alice/Movies/demo.mp4 and C:\\Users\\bob\\secret.txt",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef",
      "api_key=sk-proj-1234567890abcdef123456",
    ].join("\n");
    const redacted = redactFeedbackText(sample);
    expect(redacted).not.toContain("alice");
    expect(redacted).not.toContain("bob");
    expect(redacted).not.toContain("eyJhbGci");
    expect(redacted).not.toContain("sk-proj-");
    expect(redacted).toContain("~/Movies/demo.mp4");
    expect(redacted).toContain("%USERPROFILE%\\secret.txt");
    expect(redacted).toContain("Bearer [REDACTED]");
    expect(redacted).toContain("[REDACTED]");
  });

  it("migrates legacy raw local.key transparently into OS-sealed format without losing secrets", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-cipher-"));
    try {
      const keyFile = path.join(dir, "local.key");
      const legacy = new LocalCipher(keyFile);
      const ciphertext = legacy.encryptString("top-secret-session");
      expect(fs.readFileSync(keyFile).length).toBe(32);

      const mockProtector: KeyProtector = {
        isEncryptionAvailable: () => true,
        encryptString: (plain) => Buffer.from(`SEALED:${plain}`, "utf8"),
        decryptString: (buf) => buf.toString("utf8").replace(/^SEALED:/, ""),
      };
      const migrated = new LocalCipher(keyFile, mockProtector);
      expect(migrated.decryptString(ciphertext)).toBe("top-secret-session");
      expect(fs.readFileSync(keyFile).subarray(0, 4).toString("ascii")).toBe("OKK1");

      const reopened = new LocalCipher(keyFile, mockProtector);
      expect(reopened.decryptString(ciphertext)).toBe("top-secret-session");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("defaults desktop locale to English even on Chinese system languages, and persists explicit switches", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-locale-"));
    try {
      const published: string[] = [];
      const lang = await openDesktopLanguage(dir, ["zh-CN", "zh-Hans"], (state) => published.push(state.locale));
      expect(lang.read().locale).toBe("en");

      await lang.command({ action: "set", locale: "zh-CN" });
      expect(lang.read().locale).toBe("zh-CN");
      expect(published).toEqual(["zh-CN"]);

      const reloaded = await openDesktopLanguage(dir, ["en-US"], () => undefined);
      expect(reloaded.read().locale).toBe("zh-CN");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
