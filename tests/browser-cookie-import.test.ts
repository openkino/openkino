import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  cookieMatchesTargetSite,
  normalizeCookieImportTargetUrl,
} from "../apps/desktop/main/agent/browser-cookie-import/cookie-domain";
import { readBrowserImportCookies, readBrowserImportCookiesBatch, scanBrowserImportSites, type AgentBrowserCookie } from "../apps/desktop/main/agent/browser-cookie-import";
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

    expect(normalizeCookieImportTargetUrl("https://user:secret@shotdeck.com/login?token=abc#frag")).toEqual({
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

    // Private PSL tenants must not leak into their parent domain
    const aws = normalizeCookieImportTargetUrl("https://amazonaws.com")!;
    expect(cookieMatchesTargetSite("demo.s3.amazonaws.com", aws)).toBe(false);
    expect(cookieMatchesTargetSite("amazonaws.com", aws)).toBe(true);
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
      let storedCookies: AgentBrowserCookie[] = [
        { name: "web_session", value: "tok_acc_1", domain: ".xiaohongshu.com", path: "/", expires: -1, httpOnly: true, secure: true },
        { name: "bank_tok", value: "secret999", domain: ".bank.example.com", path: "/", expires: -1, httpOnly: true, secure: true },
      ];
      let failOpenTab = false;
      const embeddedBrowser: EmbeddedBrowserCredentials = {
        openLoginTab: (url) => { if (failOpenTab) throw new Error("tab limit"); openedUrls.push(url); },
        importCookies: async (cookies) => {
          storedCookies = [...storedCookies.filter(c => !cookies.some(n => n.domain === c.domain && n.name === c.name)), ...cookies];
          return { imported: cookies.length, rejected: 0 };
        },
        clearSiteCookies: async (site) => {
          clearedSites.push(site.siteDomain);
          storedCookies = storedCookies.filter(c => !cookieMatchesTargetSite(c.domain, site));
        },
        readCookies: async (site) => site ? storedCookies.filter(c => cookieMatchesTargetSite(c.domain, site)) : storedCookies,
        vault: {
          encrypt: (plain) => Buffer.from(`enc:${Buffer.from(plain, "utf8").toString("base64")}`, "utf8"),
          decrypt: (blob) => Buffer.from(blob.toString("utf8").replace(/^enc:/, ""), "base64").toString("utf8"),
        },
      };
      const runner = createAgentBrowserRunner(dataRoot, { embeddedBrowser });

      // Adding an account strips URL-embedded passwords and opens a tab inside the built-in browser
      const added = await runner.accounts.add("XHS", "https://u:pw@xiaohongshu.com");
      expect(added.url).toBe("https://xiaohongshu.com/");
      expect(added.active).toBe(true);
      expect(openedUrls).toEqual(["https://xiaohongshu.com/"]);

      // Hitting the 12-tab limit does not leave an orphan saved account
      failOpenTab = true;
      await expect(runner.accounts.add("Orphan", "shotdeck.com")).rejects.toThrow("tab limit");
      expect((await runner.accounts.list()).map(a => a.name)).toEqual(["XHS"]);
      failOpenTab = false;

      // Finishing login stamps lastLoginAt and snapshots live cookies to encrypted vault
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
        { name: "web_session", value: "tok_acc_1", domain: ".xiaohongshu.com", path: "/", httpOnly: true, secure: true },
      ]);
      // Unnamed downloadState without target URLs does not dump everything
      expect(await runner.downloadState(undefined, "sess-1", outFile)).toBeUndefined();

      // Adding a 2nd account for the SAME site snapshots account 1, clears live cookies for fresh login, and supports 1-click switching!
      const second = await runner.accounts.add("XHS 2", "www.xiaohongshu.com");
      expect(clearedSites).toEqual(["xiaohongshu.com"]);
      expect(second.active).toBe(true);
      // Simulate user signing in as account 2 in the built-in browser
      storedCookies.push({ name: "web_session", value: "tok_acc_2", domain: ".xiaohongshu.com", path: "/", expires: -1, httpOnly: true, secure: true });
      await runner.accounts.finishLogin(second.id);

      // Switching back to account 1 restores tok_acc_1 into the live session and marks account 2 inactive
      const afterSwitch = await runner.accounts.activate(added.id);
      expect(afterSwitch.find(a => a.id === added.id)?.active).toBe(true);
      expect(afterSwitch.find(a => a.id === second.id)?.active).toBe(false);
      expect(storedCookies.find(c => c.domain === ".xiaohongshu.com")?.value).toBe("tok_acc_1");

      // Named downloadState for inactive account 2 reads from its encrypted vault without disturbing active account 1
      const outFile2 = path.join(dataRoot, "cookies-acc2.json");
      expect(await runner.downloadState("XHS 2", "sess-1", outFile2)).toBe(outFile2);
      expect(JSON.parse(fs.readFileSync(outFile2, "utf8")).cookies[0].value).toBe("tok_acc_2");

      // Removing active account 1 clears live site cookies
      await runner.accounts.remove(added.id);
      expect(storedCookies.some(c => c.domain === ".xiaohongshu.com")).toBe(false);
      expect((await runner.accounts.list()).map(a => a.name)).toEqual(["XHS 2"]);
    } finally {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  });

  it("scans curated sites without reading Keychain and batch-imports only user-selected sites in one Keychain read", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-cookie-batch-"));
    try {
      const futureChromeUtc = BigInt(Math.floor(Date.now() / 1000) + 3600) * 1000000n + 11644473600000000n;
      createChromeCookiesDb(home, "Default", [
        { host_key: ".shotdeck.com", name: "sd_sess", value: "sd1", expires_utc: futureChromeUtc },
        { host_key: ".xiaohongshu.com", name: "web_session", value: "xhs1", expires_utc: futureChromeUtc },
        { host_key: ".bank.example.com", name: "bank_auth", encrypted_value: Buffer.from("v10bank_secret"), expires_utc: futureChromeUtc },
      ]);
      const sd = normalizeCookieImportTargetUrl("https://shotdeck.com/")!;
      const xhs = normalizeCookieImportTargetUrl("https://www.xiaohongshu.com/")!;
      const pin = normalizeCookieImportTargetUrl("https://www.pinterest.com/")!;

      const scanned = scanBrowserImportSites({ browser: "chrome", profileDirectory: "Default", targetSites: [sd, xhs, pin] }, { home });
      expect(scanned).toEqual([
        { siteDomain: "shotdeck.com", cookieCount: 1 },
        { siteDomain: "xiaohongshu.com", cookieCount: 1 },
        { siteDomain: "pinterest.com", cookieCount: 0 },
      ]);

      const readKey = vi.fn(async () => Buffer.alloc(16, 1));
      const batches = await readBrowserImportCookiesBatch(
        { browser: "chrome", profileDirectory: "Default", targetSites: [sd, xhs] },
        { home, readKey },
      );
      expect(readKey).not.toHaveBeenCalled();
      expect(batches.map(b => [b.targetSite.siteDomain, b.cookies.map(c => c.name)])).toEqual([
        ["shotdeck.com", ["sd_sess"]],
        ["xiaohongshu.com", ["web_session"]],
      ]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
