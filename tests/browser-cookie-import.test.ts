import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  cookieMatchesTargetSite,
  normalizeCookieImportTargetUrl,
} from "../apps/desktop/main/agent/browser-cookie-import/cookie-domain";
import { readBrowserImportCookies } from "../apps/desktop/main/agent/browser-cookie-import";
import { createAgentBrowserRunner, type EmbeddedBrowserCredentials } from "../apps/desktop/main/agent/agent-browser";
import { browsers, rootPath } from "../apps/desktop/main/agent/browser-cookie-import/sources";

function createChromeCookiesDb(homeDir: string, profileDir: string, rows: Array<{
  host_key: string;
  name: string;
  value?: string;
  encrypted_value?: Uint8Array;
  path?: string;
  expires_utc?: bigint;
  is_secure?: bigint;
  is_httponly?: bigint;
  samesite?: bigint;
}>) {
  const chrome = browsers.find((b) => b.browser === "chrome")!;
  const dir = path.join(rootPath(chrome.root, homeDir), profileDir);
  fs.mkdirSync(dir, { recursive: true });
  const dbPath = path.join(dir, "Cookies");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE cookies (
        host_key TEXT NOT NULL,
        name TEXT NOT NULL,
        value TEXT NOT NULL,
        encrypted_value BLOB NOT NULL,
        path TEXT NOT NULL,
        expires_utc INTEGER NOT NULL,
        is_secure INTEGER NOT NULL,
        is_httponly INTEGER NOT NULL,
        samesite INTEGER NOT NULL,
        top_frame_site_key TEXT NOT NULL
      );
    `);
    const insert = db.prepare(
      "INSERT INTO cookies (host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite, top_frame_site_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of rows) {
      insert.run(
        row.host_key,
        row.name,
        row.value ?? "",
        row.encrypted_value ?? new Uint8Array(),
        row.path ?? "/",
        row.expires_utc ?? 0n,
        row.is_secure ?? 1n,
        row.is_httponly ?? 1n,
        row.samesite ?? 1n,
        "",
      );
    }
  } finally {
    db.close();
  }
}

describe("browser cookie import target site scoping", () => {
  it("normalizes target URLs with or without scheme and resolves registrable siteDomain via PSL", () => {
    expect(normalizeCookieImportTargetUrl("https://www.xiaohongshu.com/explore")).toEqual({
      url: "https://www.xiaohongshu.com/explore",
      host: "www.xiaohongshu.com",
      siteDomain: "xiaohongshu.com",
    });
    expect(normalizeCookieImportTargetUrl("shotdeck.com")).toEqual({
      url: "https://shotdeck.com/",
      host: "shotdeck.com",
      siteDomain: "shotdeck.com",
    });
    expect(normalizeCookieImportTargetUrl("https://www.bbc.co.uk")).toEqual({
      url: "https://www.bbc.co.uk/",
      host: "www.bbc.co.uk",
      siteDomain: "bbc.co.uk",
    });
    expect(normalizeCookieImportTargetUrl("https://my-app.github.io/login")).toEqual({
      url: "https://my-app.github.io/login",
      host: "my-app.github.io",
      siteDomain: "my-app.github.io",
    });
    expect(normalizeCookieImportTargetUrl("http://localhost:3000/login")).toEqual({
      url: "http://localhost:3000/login",
      host: "localhost",
      siteDomain: "localhost",
    });

    expect(normalizeCookieImportTargetUrl("https://user:secret@shotdeck.com/login")).toEqual({
      url: "https://shotdeck.com/login",
      host: "shotdeck.com",
      siteDomain: "shotdeck.com",
    });

    expect(normalizeCookieImportTargetUrl("")).toBeNull();
    expect(normalizeCookieImportTargetUrl("com")).toBeNull();
    expect(normalizeCookieImportTargetUrl("co.uk")).toBeNull();
    expect(normalizeCookieImportTargetUrl("github.io")).toBeNull();
    expect(normalizeCookieImportTargetUrl("javascript:alert(1)")).toBeNull();
  });

  it("matches only cookies within the target registrable site and rejects lookalikes or unrelated tenants", () => {
    const xhs = normalizeCookieImportTargetUrl("https://www.xiaohongshu.com")!;
    expect(cookieMatchesTargetSite(".xiaohongshu.com", xhs)).toBe(true);
    expect(cookieMatchesTargetSite("www.xiaohongshu.com", xhs)).toBe(true);
    expect(cookieMatchesTargetSite("edith.xiaohongshu.com", xhs)).toBe(true);
    expect(cookieMatchesTargetSite("evilxiaohongshu.com", xhs)).toBe(false);
    expect(cookieMatchesTargetSite("bank.example.com", xhs)).toBe(false);

    const ghPages = normalizeCookieImportTargetUrl("https://my-app.github.io")!;
    expect(cookieMatchesTargetSite("my-app.github.io", ghPages)).toBe(true);
    expect(cookieMatchesTargetSite("other-app.github.io", ghPages)).toBe(false);
    expect(cookieMatchesTargetSite("github.io", ghPages)).toBe(false);
  });

  it("filters cookies by targetSite before Keychain decryption and excludes unrelated domains", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-cookie-import-"));
    try {
      const futureChromeUtc = BigInt(Math.floor(Date.now() / 1000) + 3600) * 1000000n + 11644473600000000n;
      const expiredChromeUtc = BigInt(Math.floor(Date.now() / 1000) - 3600) * 1000000n + 11644473600000000n;
      createChromeCookiesDb(home, "Default", [
        { host_key: ".xiaohongshu.com", name: "web_session", value: "abc123", expires_utc: futureChromeUtc },
        { host_key: "edith.xiaohongshu.com", name: "xsec", value: "xyz789", expires_utc: 0n },
        { host_key: ".xiaohongshu.com", name: "old_tok", value: "expired", expires_utc: expiredChromeUtc },
        // Unrelated personal site cookie with v10 encrypted blob — must never trigger Keychain read
        { host_key: "bank.example.com", name: "bank_auth", encrypted_value: Buffer.from("v10encrypted_bank_secret") },
      ]);

      const readKey = vi.fn(async () => Buffer.alloc(16, 1));
      const targetSite = normalizeCookieImportTargetUrl("https://www.xiaohongshu.com")!;
      const result = await readBrowserImportCookies(
        { browser: "chrome", profileDirectory: "Default", targetSite },
        { home, readKey },
      );

      expect(readKey).not.toHaveBeenCalled();
      expect(result.cookies.map((c) => `${c.domain}:${c.name}=${c.value}`)).toEqual([
        ".xiaohongshu.com:web_session=abc123",
        "edith.xiaohongshu.com:xsec=xyz789",
      ]);
      expect(result.skipped).toBe(1);
      expect(result.undecryptable).toBe(0);

      const missingSite = normalizeCookieImportTargetUrl("https://shotdeck.com")!;
      await expect(
        readBrowserImportCookies({ browser: "chrome", profileDirectory: "Default", targetSite: missingSite }, { home, readKey }),
      ).rejects.toThrow("No cookies found for shotdeck.com in this browser profile.");
      expect(readKey).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("uses the built-in browser session for account sign-in, removal, and downloads without launching external Chrome", async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-embedded-creds-"));
    try {
      const openedUrls: string[] = [];
      const clearedSites: string[] = [];
      const storedCookies = [
        { name: "web_session", value: "tok123", domain: ".xiaohongshu.com", path: "/", expires: -1, httpOnly: true, secure: true },
        { name: "bank_tok", value: "secret999", domain: ".bank.example.com", path: "/", expires: -1, httpOnly: true, secure: true },
      ];
      let failOpenTab = false;
      const embeddedBrowser: EmbeddedBrowserCredentials = {
        openLoginTab: (url) => { if (failOpenTab) throw new Error("tab limit"); openedUrls.push(url); },
        importCookies: async (cookies) => ({ imported: cookies.length, rejected: 0 }),
        clearSiteCookies: async (site) => { clearedSites.push(site.siteDomain); },
        readCookies: async (site) => site ? storedCookies.filter(c => cookieMatchesTargetSite(c.domain, site)) : storedCookies,
      };
      const runner = createAgentBrowserRunner(dataRoot, { embeddedBrowser });

      // Adding an account strips URL-embedded passwords and opens a tab inside the built-in browser
      const added = await runner.accounts.add("XHS", "https://u:pw@xiaohongshu.com");
      expect(added.url).toBe("https://xiaohongshu.com/");
      expect(openedUrls).toEqual(["https://xiaohongshu.com/"]);

      // Hitting the 12-tab limit does not leave an orphan saved account
      failOpenTab = true;
      await expect(runner.accounts.add("Orphan", "shotdeck.com")).rejects.toThrow("tab limit");
      expect((await runner.accounts.list()).map(a => a.name)).toEqual(["XHS"]);
      failOpenTab = false;

      // Finishing login stamps lastLoginAt without touching external Chrome
      const finished = await runner.accounts.finishLogin(added.id);
      expect(finished.lastLoginAt).toBeTruthy();

      // Re-login opens the built-in browser tab again
      await runner.accounts.relogin(added.id);
      expect(openedUrls).toEqual(["https://xiaohongshu.com/", "https://xiaohongshu.com/"]);

      // Unnamed downloadState exports ONLY cookies matching the download target URLs (never unrelated sites)
      const outFile = path.join(dataRoot, "cookies.json");
      const exported = await runner.downloadState(undefined, "sess-1", outFile, ["https://www.xiaohongshu.com/explore/123"]);
      expect(exported).toBe(outFile);
      const parsed = JSON.parse(fs.readFileSync(outFile, "utf8"));
      expect(parsed.cookies).toEqual([
        { name: "web_session", value: "tok123", domain: ".xiaohongshu.com", path: "/", httpOnly: true, secure: true },
      ]);
      // Unnamed downloadState without target URLs does not dump everything
      expect(await runner.downloadState(undefined, "sess-1", outFile)).toBeUndefined();

      // Two accounts on the same site: removing one preserves cookies until the last account for that site is removed
      const second = await runner.accounts.add("XHS 2", "www.xiaohongshu.com");
      await runner.accounts.remove(added.id);
      expect(clearedSites).toEqual([]);
      await runner.accounts.remove(second.id);
      expect(clearedSites).toEqual(["xiaohongshu.com"]);
      expect(await runner.accounts.list()).toEqual([]);
    } finally {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  });
});
