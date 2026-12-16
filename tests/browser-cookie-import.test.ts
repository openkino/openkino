import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  cookieMatchesTargetSite,
  normalizeCookieImportTargetUrl,
} from "../apps/desktop/main/agent/browser-cookie-import/cookie-domain";
import {
  detectBrowserImportSources,
  readBrowserImportCookies,
  readBrowserImportCookiesBatch,
  readBrowserProfileAvatarDataUrl,
  scanBrowserImportSites,
  type AgentBrowserCookie,
} from "../apps/desktop/main/agent/browser-cookie-import";
import { createAgentBrowserRunner, type EmbeddedBrowserCredentials } from "../apps/desktop/main/agent/agent-browser";
import { browsers, rootPath } from "../apps/desktop/main/agent/browser-cookie-import/sources";

function createChromeCookiesDb(
  homeDir: string,
  profileDir: string,
  rows: Array<{
    host_key: string;
    name: string;
    value?: string;
    encrypted_value?: Uint8Array;
    path?: string;
    expires_utc?: bigint;
    is_secure?: bigint;
    is_httponly?: bigint;
    samesite?: bigint;
  }>,
) {
  const chrome = browsers.find(b => b.browser === "chrome")!;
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
      expect(result.cookies.map(c => `${c.domain}:${c.name}=${c.value}`)).toEqual([
        ".xiaohongshu.com:web_session=abc123",
        "edith.xiaohongshu.com:xsec=xyz789",
      ]);
      expect(result.skipped).toBe(1);
      expect(result.undecryptable).toBe(0);

      const missingSite = normalizeCookieImportTargetUrl("https://shotdeck.com")!;
      await expect(
        readBrowserImportCookies(
          { browser: "chrome", profileDirectory: "Default", targetSite: missingSite },
          { home, readKey },
        ),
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
        {
          name: "web_session",
          value: "tok_acc_1",
          domain: ".xiaohongshu.com",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: true,
        },
        {
          name: "bank_tok",
          value: "secret999",
          domain: ".bank.example.com",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: true,
        },
      ];
      let failOpenTab = false;
      const embeddedBrowser: EmbeddedBrowserCredentials = {
        openLoginTab: url => {
          if (failOpenTab) throw new Error("tab limit");
          openedUrls.push(url);
        },
        importCookies: async cookies => {
          storedCookies = [
            ...storedCookies.filter(c => !cookies.some(n => n.domain === c.domain && n.name === c.name)),
            ...cookies,
          ];
          return { imported: cookies.length, rejected: 0 };
        },
        clearSiteCookies: async site => {
          clearedSites.push(site.siteDomain);
          storedCookies = storedCookies.filter(c => !cookieMatchesTargetSite(c.domain, site));
        },
        readCookies: async site =>
          site ? storedCookies.filter(c => cookieMatchesTargetSite(c.domain, site)) : storedCookies,
        vault: {
          encrypt: plain => Buffer.from(`enc:${Buffer.from(plain, "utf8").toString("base64")}`, "utf8"),
          decrypt: blob => Buffer.from(blob.toString("utf8").replace(/^enc:/, ""), "base64").toString("utf8"),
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
      const exported = await runner.downloadState(undefined, "sess-1", outFile, [
        "https://www.xiaohongshu.com/explore/123",
      ]);
      expect(exported).toBe(outFile);
      const parsed = JSON.parse(fs.readFileSync(outFile, "utf8"));
      expect(parsed.cookies).toEqual([
        {
          name: "web_session",
          value: "tok_acc_1",
          domain: ".xiaohongshu.com",
          path: "/",
          httpOnly: true,
          secure: true,
        },
      ]);
      // Unnamed downloadState without target URLs does not dump everything
      expect(await runner.downloadState(undefined, "sess-1", outFile)).toBeUndefined();

      // Adding a 2nd account for the SAME site snapshots account 1, clears live cookies for fresh login, and supports 1-click switching!
      const second = await runner.accounts.add("XHS 2", "www.xiaohongshu.com");
      expect(clearedSites).toEqual(["xiaohongshu.com"]);
      expect(second.active).toBe(true);
      // Simulate user signing in as account 2 in the built-in browser
      storedCookies.push({
        name: "web_session",
        value: "tok_acc_2",
        domain: ".xiaohongshu.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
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
        {
          host_key: ".bank.example.com",
          name: "bank_auth",
          encrypted_value: Buffer.from("v10bank_secret"),
          expires_utc: futureChromeUtc,
        },
      ]);
      const sd = normalizeCookieImportTargetUrl("https://shotdeck.com/")!;
      const xhs = normalizeCookieImportTargetUrl("https://www.xiaohongshu.com/")!;
      const pin = normalizeCookieImportTargetUrl("https://www.pinterest.com/")!;

      const scanned = scanBrowserImportSites(
        { browser: "chrome", profileDirectory: "Default", targetSites: [sd, xhs, pin] },
        { home },
      );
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

  it("handles P1-01..P1-07 and P2-06: clearAll, cookie-file identity, rollback, concurrency, abandoned relogin, retarget failure, and aliases", async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-p1-regression-"));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-p1-chrome-"));
    try {
      let storedCookies: AgentBrowserCookie[] = [];
      let failOpenTab = false;
      let failEncryptOnce = false;
      let failImportOnce = false;
      let reloadEvents: string[] = [];
      let reloadAllCount = 0;
      let storageClearedCount = 0;
      let changeCount = 0;

      const embeddedBrowser: EmbeddedBrowserCredentials = {
        openLoginTab: () => {
          if (failOpenTab) throw new Error("tab limit");
        },
        importCookies: async cookies => {
          if (failImportOnce) {
            failImportOnce = false;
            throw new Error("injected import exception");
          }
          storedCookies = [
            ...storedCookies.filter(c => !cookies.some(n => n.domain === c.domain && n.name === c.name)),
            ...cookies,
          ];
          return { imported: cookies.length, rejected: 0 };
        },
        clearSiteCookies: async site => {
          storedCookies = storedCookies.filter(c => !cookieMatchesTargetSite(c.domain, site));
        },
        readCookies: async site =>
          site ? storedCookies.filter(c => cookieMatchesTargetSite(c.domain, site)) : [...storedCookies],
        reloadSite: site => {
          reloadEvents.push(site.siteDomain);
        },
        reloadAllTabs: () => {
          reloadAllCount++;
        },
        clearBrowserStorage: async () => {
          storageClearedCount++;
          storedCookies = [];
        },
        onAccountsChanged: () => {
          changeCount++;
        },
        vault: {
          encrypt: plain => {
            if (failEncryptOnce) {
              failEncryptOnce = false;
              throw new Error("injected vault encrypt error");
            }
            return Buffer.from(`enc:${Buffer.from(plain, "utf8").toString("base64")}`, "utf8");
          },
          decrypt: blob => Buffer.from(blob.toString("utf8").replace(/^enc:/, ""), "base64").toString("utf8"),
        },
      };
      const runner = createAgentBrowserRunner(dataRoot, { embeddedBrowser, importHome: home });

      // --- P1-07: Alias discovery, import domain preservation, Xiaohongshu→rednote finishLogin, X/Twitter single active ---
      const futureChromeUtc = BigInt(Math.floor(Date.now() / 1000) + 3600) * 1000000n + 11644473600000000n;
      createChromeCookiesDb(home, "Default", [
        { host_key: ".rednote.com", name: "rn_tok", value: "rednote_v1", expires_utc: futureChromeUtc },
        { host_key: ".twitter.com", name: "auth_token", value: "tw_v1", expires_utc: futureChromeUtc },
        { host_key: ".refcut.io", name: "rc_sess", value: "rc_v1", expires_utc: futureChromeUtc },
        { host_key: ".shotdeck.com", name: "sd_sess", value: "sd_v1", expires_utc: futureChromeUtc },
      ]);
      const xhsTarget = normalizeCookieImportTargetUrl("https://www.xiaohongshu.com/")!;
      const xTarget = normalizeCookieImportTargetUrl("https://x.com/")!;
      const refcutTarget = normalizeCookieImportTargetUrl("https://refcut.io/")!;
      const scanned = scanBrowserImportSites(
        { browser: "chrome", profileDirectory: "Default", targetSites: [xhsTarget, xTarget, refcutTarget] },
        { home },
      );
      expect(scanned).toEqual([
        { siteDomain: "xiaohongshu.com", cookieCount: 1 },
        { siteDomain: "x.com", cookieCount: 1 },
        { siteDomain: "refcut.io", cookieCount: 1 },
      ]);
      // Preserves exact original `.rednote.com` & `.twitter.com` cookie domains
      const aliasRead = await readBrowserImportCookiesBatch(
        { browser: "chrome", profileDirectory: "Default", targetSites: [xhsTarget, xTarget] },
        { home },
      );
      expect(aliasRead[0].cookies[0].domain).toBe(".rednote.com");
      expect(aliasRead[1].cookies[0].domain).toBe(".twitter.com");

      // Xiaohongshu login finishing with only .rednote.com cookies succeeds
      const xhsAcc = await runner.accounts.add("XHS Main", "https://www.xiaohongshu.com/");
      // P1-05: finishLogin with 0 cookies fails instead of saving an empty vault
      await expect(runner.accounts.finishLogin(xhsAcc.id)).rejects.toThrow(/No sign-in cookies found/);
      storedCookies.push({
        name: "rn_tok",
        value: "rn_live",
        domain: ".rednote.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      const xhsDone = await runner.accounts.finishLogin(xhsAcc.id);
      expect(xhsDone.lastLoginAt).toBeTruthy();
      expect(xhsDone.pendingLogin).toBe(false);

      // Twitter & X share one site scope so only one can be active at once
      const xAccA = await runner.accounts.add("X Account A", "https://x.com/");
      storedCookies.push({
        name: "auth_token",
        value: "tok_A",
        domain: ".x.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      await runner.accounts.finishLogin(xAccA.id);
      const twAccB = await runner.accounts.add("Twitter Account B", "https://twitter.com/");
      storedCookies.push({
        name: "auth_token",
        value: "tok_B",
        domain: ".twitter.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      await runner.accounts.finishLogin(twAccB.id);
      const listAfterTwo = await runner.accounts.list();
      expect(listAfterTwo.find(a => a.id === xAccA.id)?.active).toBe(false);
      expect(listAfterTwo.find(a => a.id === twAccB.id)?.active).toBe(true);
      expect(listAfterTwo.find(a => a.id === twAccB.id)?.url).toBe("https://twitter.com/");

      // --- P1-05: Abandoning re-login does NOT destroy A's existing saved vault ---
      await runner.accounts.relogin(xAccA.id);
      const pendingList = await runner.accounts.list();
      expect(pendingList.find(a => a.id === xAccA.id)?.pendingLogin).toBe(true);
      // User closes login tab without signing in, then switches back to B, then switches to A
      await runner.accounts.activate(twAccB.id);
      expect(storedCookies.find(c => c.domain === ".twitter.com")?.value).toBe("tok_B");
      await runner.accounts.activate(xAccA.id);
      expect(storedCookies.find(c => c.domain === ".x.com")?.value).toBe("tok_A");

      // --- P1-06: Agent retargeting failure at 12-tab limit preserves original URL & vault ---
      await runner.accounts.activate(twAccB.id);
      failOpenTab = true;
      await expect(
        runner.run(
          { args: ["login", "--account", "X Account A", "https://shotdeck.com/"], session: "s1" },
          new AbortController().signal,
        ),
      ).rejects.toThrow("tab limit");
      failOpenTab = false;
      const afterRetargetFail = await runner.accounts.list();
      expect(afterRetargetFail.find(a => a.id === xAccA.id)?.url).toBe("https://x.com/");
      // X Account A's original vault is still intact and activatable
      await runner.accounts.activate(xAccA.id);
      expect(storedCookies.find(c => c.domain === ".x.com")?.value).toBe("tok_A");

      // --- P1-03: Injected vault encryption error and import exception roll back live & persisted state without reloading ---
      reloadEvents = [];
      failEncryptOnce = true;
      await expect(runner.accounts.activate(twAccB.id)).rejects.toThrow("injected vault encrypt error");
      expect(storedCookies.find(c => c.domain === ".x.com")?.value).toBe("tok_A");
      expect((await runner.accounts.list()).find(a => a.id === xAccA.id)?.active).toBe(true);
      expect(reloadEvents).toEqual([]);

      failImportOnce = true;
      await expect(runner.accounts.activate(twAccB.id)).rejects.toThrow("injected import exception");
      expect(storedCookies.find(c => c.domain === ".x.com")?.value).toBe("tok_A");
      expect((await runner.accounts.list()).find(a => a.id === xAccA.id)?.active).toBe(true);
      expect(reloadEvents).toEqual([]);

      // --- P1-02: importCookieFile assigns explicit account identity and never overwrites B's vault ---
      await runner.accounts.activate(twAccB.id);
      const fileImport = await runner.accounts.importCookieFile(
        {
          cookies: [
            {
              name: "auth_token",
              value: "tok_D",
              domain: ".x.com",
              path: "/",
              expires: -1,
              httpOnly: true,
              secure: true,
            },
          ],
          skipped: 0,
        },
        "export.json",
      );
      expect(fileImport.imported).toBe(1);
      expect(storedCookies.find(c => c.domain === ".x.com")?.value).toBe("tok_D");
      // Switching to A then back to B still restores B's original tok_B (not tok_D!)
      await runner.accounts.activate(xAccA.id);
      await runner.accounts.activate(twAccB.id);
      expect(storedCookies.find(c => c.domain === ".twitter.com")?.value).toBe("tok_B");

      // --- P1-04: Concurrent importCookieFile / mutations do not lose saved accounts ---
      const [c1, c2] = await Promise.all([
        runner.accounts.importCookieFile(
          {
            cookies: [
              {
                name: "sd_sess",
                value: "sd_c1",
                domain: ".shotdeck.com",
                path: "/",
                expires: -1,
                httpOnly: true,
                secure: true,
              },
            ],
            skipped: 0,
          },
          "sd.json",
        ),
        runner.accounts.importCookieFile(
          {
            cookies: [
              {
                name: "rc_sess",
                value: "rc_c2",
                domain: ".refcut.io",
                path: "/",
                expires: -1,
                httpOnly: true,
                secure: true,
              },
            ],
            skipped: 0,
          },
          "rc.json",
        ),
      ]);
      expect(c1.imported).toBe(1);
      expect(c2.imported).toBe(1);
      const afterConcurrent = await runner.accounts.list();
      expect(afterConcurrent.some(a => a.url?.includes("shotdeck.com"))).toBe(true);
      expect(afterConcurrent.some(a => a.url?.includes("refcut.io"))).toBe(true);

      // --- P2-06: importBatch uses isolated synthetic importHome and returns explicit results for every item (including >30 limit) ---
      const batchMixed = await runner.accounts.importBatch({
        browser: "chrome",
        profileDirectory: "Default",
        sites: [
          { url: "ftp://example.org/", name: "Bad" },
          { url: "https://x.com/", name: "X" },
          { url: "https://twitter.com/", name: "DupX" },
        ],
      });
      expect(batchMixed.results).toHaveLength(3);
      expect(batchMixed.results[0].errorCode).toBe("invalid_url");
      expect(batchMixed.results[1].imported).toBe(1);
      expect(batchMixed.results[1].account?.url).toBe("https://twitter.com/");
      expect(batchMixed.results[2].errorCode).toBe("duplicate_site");

      const thirtyOne = await runner.accounts.importBatch({
        browser: "chrome",
        profileDirectory: "Default",
        sites: Array.from({ length: 31 }, (_, i) => ({ url: `ftp://bad-${i}.example/`, name: `Bad ${i}` })),
      });
      expect(thirtyOne.results).toHaveLength(31);
      expect(thirtyOne.results[30].errorCode).toBe("limit_exceeded");

      // --- P1-05: Repeated relogin preserves pendingRestoreAccountId; cross-site cancel clears unfinished target cookies ---
      await runner.accounts.activate(twAccB.id);
      await runner.accounts.relogin(xAccA.id);
      await runner.accounts.relogin(xAccA.id); // repeated relogin must keep B as pendingRestoreAccountId
      await runner.accounts.cancelLogin(xAccA.id);
      expect((await runner.accounts.list()).find(a => a.id === twAccB.id)?.active).toBe(true);
      expect(storedCookies.find(c => c.domain === ".twitter.com")?.value).toBe("tok_B");

      // Cross-site retargeting cancel with no previous target account clears unfinished target cookies
      const emptySiteAcc = await runner.accounts.add("Solo X", "https://x.com/");
      storedCookies.push({
        name: "auth_token",
        value: "solo_tok",
        domain: ".x.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      await runner.accounts.finishLogin(emptySiteAcc.id);
      await runner.accounts.relogin(emptySiteAcc.id, "https://pinterest.com/");
      storedCookies.push({
        name: "pin_sess",
        value: "unfinished_pin",
        domain: ".pinterest.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      await runner.accounts.cancelLogin(emptySiteAcc.id);
      expect(storedCookies.some(c => c.domain === ".pinterest.com")).toBe(false);

      // --- P1-06: Active retargeting at tab-limit preserves confirmed vault; removing pending retargeted account clears target not sibling ---
      await runner.accounts.activate(xAccA.id);
      storedCookies.push({
        name: "auth_token",
        value: "mutated_live_A",
        domain: ".x.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      failOpenTab = true;
      await expect(runner.accounts.relogin(xAccA.id, "https://behance.net/")).rejects.toThrow("tab limit");
      failOpenTab = false;
      // Original vault of xAccA must still hold tok_A (not mutated_live_A)
      await runner.accounts.activate(twAccB.id);
      await runner.accounts.activate(xAccA.id);
      expect(storedCookies.find(c => c.domain === ".x.com")?.value).toBe("tok_A");

      // Removing inactive X account while pending retargeted to Behance clears Behance, preserves active X sibling
      await runner.accounts.activate(twAccB.id);
      await runner.accounts.relogin(emptySiteAcc.id, "https://behance.net/");
      storedCookies.push({
        name: "bh_tok",
        value: "unfinished_bh",
        domain: ".behance.net",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      await runner.accounts.remove(emptySiteAcc.id);
      expect(storedCookies.some(c => c.domain === ".behance.net")).toBe(false);
      expect(storedCookies.find(c => c.domain === ".twitter.com")?.value).toBe("tok_B");

      // --- P1-07: Alias-only reimport into existing X account updates URL to twitter.com ---
      await runner.accounts.importCookies({ browser: "chrome", profileDirectory: "Default", accountId: xAccA.id });
      expect((await runner.accounts.list()).find(a => a.id === xAccA.id)?.url).toBe("https://twitter.com/");

      // --- P1-01: clearAll wipes storage, vaults (including orphaned vaults), login metadata, prevents recovery, reloads all tabs ---
      const orphanVault = path.join(dataRoot, "browser-accounts", "orphaned-old-account", "cookies.vault");
      fs.mkdirSync(path.dirname(orphanVault), { recursive: true });
      fs.writeFileSync(orphanVault, "stale-vault-bytes");
      const prevChanges = changeCount;
      await runner.accounts.clearAll();
      expect(fs.existsSync(orphanVault)).toBe(false);
      expect(storageClearedCount).toBe(1);
      expect(reloadAllCount).toBe(1);
      expect(changeCount).toBeGreaterThan(prevChanges);
      expect(storedCookies).toEqual([]);
      const clearedAccounts = await runner.accounts.list();
      expect(clearedAccounts.every(a => a.lastLoginAt === null && a.active === false)).toBe(true);
      const dlFile = path.join(dataRoot, "after-clear.json");
      expect(await runner.downloadState("X Account A", "s1", dlFile)).toBeUndefined();
      await expect(runner.accounts.activate(xAccA.id)).rejects.toThrow(/No saved sign-in snapshot/);
    } finally {
      fs.rmSync(dataRoot, { recursive: true, force: true });
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("handles P1-03 partial clear/restore, concurrent downloadState isolation, and legacy multi-active alias stores", async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-r2-p1-"));
    try {
      let storedCookies: AgentBrowserCookie[] = [];
      let failAfterFirstRemove = false;
      let rejectSecondOnRestore = false;
      let pauseImportResolve: (() => void) | null = null;
      let pauseImportStarted: (() => void) | null = null;

      const embeddedBrowser: EmbeddedBrowserCredentials = {
        openLoginTab: () => {},
        importCookies: async cookies => {
          if (rejectSecondOnRestore && cookies.length >= 2) {
            rejectSecondOnRestore = false;
            storedCookies = [...storedCookies, cookies[0]];
            return { imported: 1, rejected: cookies.length - 1, firstError: "rejected 2nd cookie" };
          }
          storedCookies = [
            ...storedCookies.filter(c => !cookies.some(n => n.domain === c.domain && n.name === c.name)),
            ...cookies,
          ];
          if (pauseImportResolve) {
            pauseImportStarted?.();
            await new Promise<void>(resolve => {
              const done = pauseImportResolve!;
              pauseImportResolve = null;
              done();
              setTimeout(resolve, 25);
            });
          }
          return { imported: cookies.length, rejected: 0 };
        },
        clearSiteCookies: async site => {
          if (failAfterFirstRemove) {
            failAfterFirstRemove = false;
            const idx = storedCookies.findIndex(c => cookieMatchesTargetSite(c.domain, site));
            if (idx >= 0) storedCookies.splice(idx, 1);
            throw new Error("partial clear failure");
          }
          storedCookies = storedCookies.filter(c => !cookieMatchesTargetSite(c.domain, site));
        },
        readCookies: async site =>
          site ? storedCookies.filter(c => cookieMatchesTargetSite(c.domain, site)) : [...storedCookies],
        vault: {
          encrypt: plain => Buffer.from(`enc:${Buffer.from(plain, "utf8").toString("base64")}`, "utf8"),
          decrypt: blob => Buffer.from(blob.toString("utf8").replace(/^enc:/, ""), "base64").toString("utf8"),
        },
      };
      const runner = createAgentBrowserRunner(dataRoot, { embeddedBrowser });

      // Seed A (1 cookie) and B (2 cookies, active)
      const accA = await runner.accounts.add("A", "https://x.com/");
      storedCookies.push({
        name: "c1",
        value: "A1",
        domain: ".x.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      await runner.accounts.finishLogin(accA.id);
      const accB = await runner.accounts.add("B", "https://x.com/");
      storedCookies.push(
        { name: "c1", value: "B1", domain: ".x.com", path: "/", expires: -1, httpOnly: true, secure: true },
        { name: "c2", value: "B2", domain: ".x.com", path: "/", expires: -1, httpOnly: true, secure: true },
      );
      await runner.accounts.finishLogin(accB.id);

      // P1-03a: Partial clearSiteCookies failure rolls back BOTH cookies of B
      failAfterFirstRemove = true;
      await expect(runner.accounts.activate(accA.id)).rejects.toThrow("partial clear failure");
      expect(storedCookies.map(c => c.value).sort()).toEqual(["B1", "B2"]);

      // P1-03b: Partial restore (1 of 2 cookies restored) is reported as rollback failure, not swallowed
      failAfterFirstRemove = true;
      rejectSecondOnRestore = true;
      await expect(runner.accounts.activate(accA.id)).rejects.toThrow(/rollback failed.*rejected 2nd cookie/);
      // Restore clean B state
      storedCookies = [
        { name: "c1", value: "B1", domain: ".x.com", path: "/", expires: -1, httpOnly: true, secure: true },
        { name: "c2", value: "B2", domain: ".x.com", path: "/", expires: -1, httpOnly: true, secure: true },
      ];

      // Concurrent downloadState("B") while switching B -> A waits for the lock and returns ONLY B's cookies
      let importStarted = false;
      pauseImportStarted = () => {
        importStarted = true;
      };
      pauseImportResolve = () => {};
      const switchPromise = runner.accounts.activate(accA.id);
      const dlFile = path.join(dataRoot, "dl-b-during-switch.json");
      const dlPromise = runner.downloadState("B", "s1", dlFile);
      await Promise.all([switchPromise, dlPromise]);
      expect(importStarted).toBe(true);
      const dlCookies = JSON.parse(fs.readFileSync(dlFile, "utf8"))
        .cookies.map((c: AgentBrowserCookie) => c.value)
        .sort();
      expect(dlCookies).toEqual(["B1", "B2"]);

      // P1-07 Legacy multi-active alias store upgrade: simulate 4dc737f store with both x.com & twitter.com active + mixed live cookies
      const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-legacy-alias-"));
      try {
        const accountsDir = path.join(legacyDir, "browser-accounts");
        fs.mkdirSync(path.join(accountsDir, "leg-a"), { recursive: true });
        fs.mkdirSync(path.join(accountsDir, "leg-b"), { recursive: true });
        const enc = embeddedBrowser.vault!.encrypt;
        fs.writeFileSync(
          path.join(accountsDir, "leg-a", "cookies.vault"),
          enc(
            JSON.stringify({
              siteDomain: "x.com",
              cookies: [
                { name: "tok", value: "A", domain: ".x.com", path: "/", expires: -1, httpOnly: true, secure: true },
              ],
            }),
          ),
        );
        fs.writeFileSync(
          path.join(accountsDir, "leg-b", "cookies.vault"),
          enc(
            JSON.stringify({
              siteDomain: "twitter.com",
              cookies: [
                {
                  name: "tok",
                  value: "B",
                  domain: ".twitter.com",
                  path: "/",
                  expires: -1,
                  httpOnly: true,
                  secure: true,
                },
              ],
            }),
          ),
        );
        fs.writeFileSync(
          path.join(accountsDir, "index.json"),
          JSON.stringify([
            { id: "leg-a", name: "LegA", url: "https://x.com/", lastLoginAt: "2026-12-01T00:00:00.000Z", active: true },
            {
              id: "leg-b",
              name: "LegB",
              url: "https://twitter.com/",
              lastLoginAt: "2026-12-02T00:00:00.000Z",
              active: true,
            },
          ]),
        );
        storedCookies = [
          { name: "tok", value: "A", domain: ".x.com", path: "/", expires: -1, httpOnly: true, secure: true },
          { name: "tok", value: "B", domain: ".twitter.com", path: "/", expires: -1, httpOnly: true, secure: true },
        ];
        const legacyRunner = createAgentBrowserRunner(legacyDir, { embeddedBrowser });
        const listed = await legacyRunner.accounts.list();
        expect(listed.find(a => a.id === "leg-a")?.active).toBe(false);
        expect(listed.find(a => a.id === "leg-b")?.active).toBe(true);

        const dlA = path.join(legacyDir, "a.json");
        const dlB = path.join(legacyDir, "b.json");
        await legacyRunner.downloadState("LegA", "s", dlA);
        await legacyRunner.downloadState("LegB", "s", dlB);
        expect(JSON.parse(fs.readFileSync(dlA, "utf8")).cookies.map((c: AgentBrowserCookie) => c.value)).toEqual(["A"]);
        expect(JSON.parse(fs.readFileSync(dlB, "utf8")).cookies.map((c: AgentBrowserCookie) => c.value)).toEqual(["B"]);

        // Removing displayed-inactive LegA must NOT clear LegB's live login OR leave legacy A cookies in live session
        await legacyRunner.accounts.remove("leg-a");
        const reopenedLegacy = createAgentBrowserRunner(legacyDir, { embeddedBrowser });
        const dlBAfterRemove = path.join(legacyDir, "b-after-remove.json");
        await reopenedLegacy.downloadState("LegB", "s", dlBAfterRemove);
        expect(
          JSON.parse(fs.readFileSync(dlBAfterRemove, "utf8")).cookies.map((c: AgentBrowserCookie) => c.value),
        ).toEqual(["B"]);

        // Importing unrelated ShotDeck leaves LegB pure ["B"]
        await reopenedLegacy.accounts.importCookieFile(
          {
            cookies: [
              {
                name: "sd",
                value: "SD",
                domain: ".shotdeck.com",
                path: "/",
                expires: -1,
                httpOnly: true,
                secure: true,
              },
            ],
            skipped: 0,
          },
          "sd.json",
        );
        const dlBAfterOther = path.join(legacyDir, "b-after-other.json");
        await reopenedLegacy.downloadState("LegB", "s", dlBAfterOther);
        expect(
          JSON.parse(fs.readFileSync(dlBAfterOther, "utf8")).cookies.map((c: AgentBrowserCookie) => c.value),
        ).toEqual(["B"]);

        // Importing C into X scope must preserve LegB's vault as pure ["B"]
        await reopenedLegacy.accounts.importCookieFile(
          {
            cookies: [
              { name: "tok", value: "C", domain: ".x.com", path: "/", expires: -1, httpOnly: true, secure: true },
            ],
            skipped: 0,
          },
          "c.json",
        );
        await reopenedLegacy.accounts.activate("leg-b");
        expect(
          storedCookies
            .filter(c => cookieMatchesTargetSite(c.domain, normalizeCookieImportTargetUrl("https://x.com/")!))
            .map(c => c.value),
        ).toEqual(["B"]);
      } finally {
        fs.rmSync(legacyDir, { recursive: true, force: true });
      }

      // P1-06: Incomplete restoration (1/2 cookies) during remove/cancel of pending retargeted account must fail without committing
      await runner.accounts.activate(accB.id);
      const sdRetargetAcc = await runner.accounts.add("SD Pending", "https://shotdeck.com/");
      storedCookies.push({
        name: "sd_tok",
        value: "SD1",
        domain: ".shotdeck.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      });
      await runner.accounts.finishLogin(sdRetargetAcc.id);
      await runner.accounts.relogin(sdRetargetAcc.id, "https://x.com/");
      // Trying to cancel when restore accepts only 1 of B's 2 cookies must throw and NOT overwrite B's 2-cookie vault
      rejectSecondOnRestore = true;
      await expect(runner.accounts.cancelLogin(sdRetargetAcc.id)).rejects.toThrow(/rejected 2nd cookie/);
      // Trying to remove when restore accepts only 1 of B's 2 cookies must throw and keep account intact
      rejectSecondOnRestore = true;
      await expect(runner.accounts.remove(sdRetargetAcc.id)).rejects.toThrow(/rejected 2nd cookie/);
      // Clean cancel restores BOTH of B's cookies intact
      await runner.accounts.cancelLogin(sdRetargetAcc.id);
      expect(
        storedCookies
          .filter(c => c.domain === ".x.com")
          .map(c => c.value)
          .sort(),
      ).toEqual(["B1", "B2"]);
    } finally {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  });

  it("extracts verified raster Chrome profile avatar data URLs and rejects SVG/traversal files", async () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-profile-avatar-"));
    try {
      const chromeRoot = path.join(fakeHome, "Library", "Application Support", "Google", "Chrome");
      const p1 = path.join(chromeRoot, "Profile 1");
      const p2 = path.join(chromeRoot, "Profile 2");
      fs.mkdirSync(path.join(p1, "Network"), { recursive: true });
      fs.mkdirSync(path.join(p2, "Network"), { recursive: true });
      fs.writeFileSync(path.join(p1, "Network", "Cookies"), "");
      fs.writeFileSync(path.join(p2, "Network", "Cookies"), "");
      const pngBytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2f0AAAAASUVORK5CYII=",
        "base64",
      );
      fs.writeFileSync(path.join(p1, "Google Profile Picture.png"), pngBytes);
      fs.writeFileSync(path.join(p2, "evil.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
      fs.writeFileSync(
        path.join(chromeRoot, "Local State"),
        JSON.stringify({
          profile: {
            info_cache: {
              "Profile 1": { name: "popshot", gaia_picture_file_name: "Google Profile Picture.png" },
              "Profile 2": { name: "bad", gaia_picture_file_name: "evil.svg" },
            },
          },
        }),
      );

      const sources = await detectBrowserImportSources(fakeHome);
      expect(sources).toHaveLength(1);
      const popshotProfile = sources[0].profiles.find(p => p.directory === "Profile 1");
      const badProfile = sources[0].profiles.find(p => p.directory === "Profile 2");
      expect(popshotProfile?.avatarDataUrl).toBe(`data:image/png;base64,${pngBytes.toString("base64")}`);
      expect(badProfile?.avatarDataUrl).toBeUndefined();
      expect(readBrowserProfileAvatarDataUrl("chrome", "Profile 1", fakeHome)).toBe(popshotProfile?.avatarDataUrl);
      expect(readBrowserProfileAvatarDataUrl("chrome", "Profile 2", fakeHome)).toBeUndefined();
      expect(readBrowserProfileAvatarDataUrl("chrome", "../etc", fakeHome)).toBeUndefined();
    } finally {
      fs.rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});
