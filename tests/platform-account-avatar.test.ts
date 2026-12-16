import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PlatformService } from "../apps/desktop/main/platform/platform";

const passThroughCipher = {
  encryptString: (s: string) => Buffer.from(s, "utf8"),
  decryptString: (b: Buffer) => b.toString("utf8"),
};

function makeFakeFetch(routes: Record<string, unknown>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const key = Object.keys(routes).find(route => url.endsWith(route));
    if (!key) return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    return new Response(JSON.stringify(routes[key]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

describe("PlatformService user profile & avatarUrl", () => {
  it("persists validated https avatarUrl and name on login and returns them from account", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openkino-platform-avatar-"));
    try {
      const fakeFetch = makeFakeFetch({
        "/api/auth/sign-in/email": {
          token: "tok-1",
          user: {
            id: "user-1",
            email: "qiyuan@openkino.app",
            name: "Qiyuan",
            image: "https://lh3.googleusercontent.com/a/example-avatar=s96-c",
          },
        },
        "/api/account/wallet": { wallet: { available: 1280, reserved: 0 } },
      });
      const svc = new PlatformService(dir, {} as never, passThroughCipher, fakeFetch, {
        origin: "http://127.0.0.1:4321",
        development: true,
        openExternal: async () => {},
      });
      const login = await svc.authenticate({
        action: "login",
        email: "qiyuan@openkino.app",
        password: "password12345",
      });
      expect(login.authenticated).toBe(true);
      expect(login.name).toBe("Qiyuan");
      expect(login.avatarUrl).toBe("https://lh3.googleusercontent.com/a/example-avatar=s96-c");

      const account = await svc.command({ action: "account" });
      expect(account.authenticated).toBe(true);
      expect(account.name).toBe("Qiyuan");
      expect(account.avatarUrl).toBe("https://lh3.googleusercontent.com/a/example-avatar=s96-c");
      expect(account.wallet?.available).toBe(1280);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("drops unsafe non-https or credentialed avatar URLs and falls back cleanly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openkino-platform-avatar-unsafe-"));
    try {
      const fakeFetch = makeFakeFetch({
        "/api/auth/sign-in/email": {
          token: "tok-2",
          user: {
            id: "user-2",
            email: "safe@openkino.app",
            name: "Safe User",
            image: "javascript:alert(1)",
          },
        },
        "/api/account/wallet": { wallet: { available: 500, reserved: 0 } },
        "/api/auth/get-session": {
          user: {
            id: "user-2",
            email: "safe@openkino.app",
            name: "Safe User",
            image: "https://user:pass@evil.example/avatar.png",
          },
        },
      });
      const svc = new PlatformService(dir, {} as never, passThroughCipher, fakeFetch, {
        origin: "http://127.0.0.1:4321",
        development: true,
        openExternal: async () => {},
      });
      const login = await svc.authenticate({ action: "login", email: "safe@openkino.app", password: "password12345" });
      expect(login.avatarUrl).toBeUndefined();
      expect(login.name).toBe("Safe User");

      const account = await svc.command({ action: "account" });
      expect(account.avatarUrl).toBeUndefined();
      expect(account.name).toBe("Safe User");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("preserves session identity & checkout URLs across profile enrichment, retries after 503, and sanitizes load/wallet (P1-10, P2-12, P2-14)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openkino-platform-p1-10-"));
    try {
      let releaseLink!: () => void;
      const linkGate = new Promise<void>(resolve => {
        releaseLink = resolve;
      });
      let getSessionCalls = 0;

      const fakeFetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith("/api/auth/sign-in/email")) {
          return new Response(
            JSON.stringify({
              token: "tok-10",
              user: { id: "user-10", email: "user10@openkino.app", name: "User 10" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/auth/desktop-account/link")) {
          await linkGate;
          return new Response(
            JSON.stringify({
              url: `http://127.0.0.1:4321/account#desktop_link=${"a".repeat(64)}`,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/account/wallet")) {
          // Include a spoofed avatarUrl in wallet payload to verify allowlisting (P2-14)
          return new Response(
            JSON.stringify({
              wallet: { available: 900, reserved: 0 },
              avatarUrl: "data:image/png;base64,spoofed",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/account/ledger")) {
          return new Response(JSON.stringify({ entries: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/account/orders")) {
          return new Response(
            JSON.stringify({
              orders: [
                {
                  id: "ord-1",
                  status: "pending",
                  credits: 100,
                  checkout_url: "https://pancake.waffo.ai/pay/123",
                  created_at: 1,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/auth/get-session")) {
          getSessionCalls++;
          // P2-12: first call returns transient 503; second call succeeds with HTTPS avatar
          if (getSessionCalls === 1) {
            return new Response(JSON.stringify({ error: "temporarily unavailable" }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(
            JSON.stringify({
              user: {
                id: "user-10",
                email: "user10@openkino.app",
                name: "User 10",
                image: "https://lh3.googleusercontent.com/a/enriched=s96-c",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }) as typeof fetch;

      const svc = new PlatformService(dir, {} as never, passThroughCipher, fakeFetch, {
        origin: "http://127.0.0.1:4321",
        development: true,
        openExternal: async () => {},
      });
      await svc.authenticate({ action: "login", email: "user10@openkino.app", password: "password12345" });

      // First account call gets 503 on get-session, still records checkout URL from orders
      const first = await svc.command({ action: "account", includeHistory: true });
      expect(first.avatarUrl).toBeUndefined();
      expect(svc.trustedCheckoutUrl("https://pancake.waffo.ai/pay/123")).toBe(true);

      // P1-10: start accountWebsiteUrl(), then enrich avatar concurrently; link must NOT fail with 账号已切换 and checkout URL must remain trusted
      const linkPromise = svc.accountWebsiteUrl();
      const [secondA, secondB] = await Promise.all([
        svc.command({ action: "account" }),
        svc.command({ action: "account" }),
      ]);
      expect(secondA.avatarUrl).toBe("https://lh3.googleusercontent.com/a/enriched=s96-c");
      expect(secondB.avatarUrl).toBe("https://lh3.googleusercontent.com/a/enriched=s96-c");
      expect(getSessionCalls).toBe(2); // P2-12: coalesced overlapping refreshes into one retry!
      expect(svc.trustedCheckoutUrl("https://pancake.waffo.ai/pay/123")).toBe(true);
      releaseLink();
      await expect(linkPromise).resolves.toBe(`http://127.0.0.1:4321/account#desktop_link=${"a".repeat(64)}`);

      // P2-14: tampered session.bin with http:// avatar is sanitized on load()
      const { writeFile } = await import("node:fs/promises");
      await writeFile(
        join(dir, "session.bin"),
        passThroughCipher.encryptString(
          JSON.stringify({
            token: "tok-10",
            userId: "user-10",
            email: "user10@openkino.app",
            name: "User 10",
            avatarUrl: "http://insecure.example/avatar.png",
          }),
        ),
      );
      const reloaded = new PlatformService(dir, {} as never, passThroughCipher, fakeFetch, {
        origin: "http://127.0.0.1:4321",
        development: true,
        openExternal: async () => {},
      });
      await reloaded.load();
      const loadedAcc = await reloaded.command({ action: "account" });
      expect(loadedAcc.avatarUrl).toBe("https://lh3.googleusercontent.com/a/enriched=s96-c");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("invalidates completed google-poll receipt after session expires on 401 (P2-13)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openkino-platform-p2-13-"));
    const { vi } = await import("vitest");
    vi.useFakeTimers();
    try {
      const fakeFetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith("/api/auth/device/code")) {
          return new Response(
            JSON.stringify({
              device_code: "dev-code-1",
              user_code: "ABCD-1234",
              verification_uri_complete: "https://desktop.openkino.app/device?user_code=ABCD-1234",
              expires_in: 300,
              interval: 5,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/auth/device/token")) {
          return new Response(JSON.stringify({ access_token: "google-tok-1" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/auth/get-session")) {
          return new Response(
            JSON.stringify({
              user: {
                id: "g-user-1",
                email: "g@openkino.app",
                name: "Google User",
                image: "https://lh3.googleusercontent.com/a/g=s96-c",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/account/wallet")) {
          // Empty / non-JSON 401 response must still clear session and invalidate google-poll receipt
          return new Response("Unauthorized", { status: 401, headers: { "Content-Type": "text/plain" } });
        }
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }) as typeof fetch;

      const svc = new PlatformService(dir, {} as never, passThroughCipher, fakeFetch, {
        origin: "https://desktop.openkino.app",
        openExternal: async () => {},
      });
      await svc.authenticate({ action: "google-start", openBrowser: false });
      await vi.advanceTimersByTimeAsync(5000);
      vi.useRealTimers();
      let polledBefore401 = await svc.authenticate({ action: "google-poll" });
      for (let i = 0; i < 20 && !polledBefore401.authenticated; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        polledBefore401 = await svc.authenticate({ action: "google-poll" });
      }
      expect(polledBefore401.authenticated).toBe(true);
      expect(polledBefore401.avatarUrl).toBe("https://lh3.googleusercontent.com/a/g=s96-c");

      // Session expires with HTTP 401 on wallet refresh
      const after401 = await svc.command({ action: "account" });
      expect(after401.authenticated).toBe(false);
      expect(svc.signedIn).toBe(false);

      // P2-13: subsequent google-poll must NOT return stale authenticated:true receipt
      const polledAfter401 = await svc.authenticate({ action: "google-poll" });
      expect(polledAfter401.authenticated).toBe(false);
      expect(polledAfter401.avatarUrl).toBeUndefined();
    } finally {
      vi.useRealTimers();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("caches verified raster avatarDataUrl in main process, falls back to /api/account/me, and clears cache on logout", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openkino-platform-avatar-cache-"));
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2f0AAAAASUVORK5CYII=",
      "base64",
    );
    let avatarFetches = 0;
    try {
      const fakeFetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith("/api/auth/sign-in/email")) {
          return new Response(
            JSON.stringify({
              token: "tok-cache",
              user: { id: "user-cache", email: "cache@openkino.app", name: "Cache User" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/account/wallet")) {
          return new Response(JSON.stringify({ wallet: { available: 400, reserved: 0 } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/auth/get-session")) {
          // Simulate get-session without image, forcing fallback to /api/account/me
          return new Response(
            JSON.stringify({
              user: { id: "user-cache", email: "cache@openkino.app", name: "Cache User", image: null },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/account/me")) {
          return new Response(
            JSON.stringify({
              user: {
                id: "user-cache",
                email: "cache@openkino.app",
                name: "Cache User",
                image: "https://lh3.googleusercontent.com/a/cached-google-avatar=s96-c",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url === "https://lh3.googleusercontent.com/a/cached-google-avatar=s96-c") {
          avatarFetches += 1;
          return new Response(pngBytes, { status: 200, headers: { "Content-Type": "image/png" } });
        }
        if (url.endsWith("/api/auth/sign-out")) {
          return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }) as typeof fetch;

      const svc = new PlatformService(dir, {} as never, passThroughCipher, fakeFetch, {
        origin: "http://127.0.0.1:4321",
        development: true,
        openExternal: async () => {},
      });
      await svc.authenticate({ action: "login", email: "cache@openkino.app", password: "password12345" });
      const account = await svc.command({ action: "account" });
      expect(account.avatarUrl).toBe("https://lh3.googleusercontent.com/a/cached-google-avatar=s96-c");
      expect(account.avatarDataUrl).toBe(`data:image/png;base64,${pngBytes.toString("base64")}`);
      expect(avatarFetches).toBe(1);

      // Reload from disk: avatarDataUrl is immediately restored from avatar-cache.json with zero remote fetches
      const reloaded = new PlatformService(dir, {} as never, passThroughCipher, fakeFetch, {
        origin: "http://127.0.0.1:4321",
        development: true,
        openExternal: async () => {},
      });
      await reloaded.load();
      const restored = await reloaded.command({ action: "account" });
      expect(restored.avatarDataUrl).toBe(`data:image/png;base64,${pngBytes.toString("base64")}`);
      expect(avatarFetches).toBe(1);

      await reloaded.authenticate({ action: "logout" });
      const signedOut = await reloaded.command({ action: "account" });
      expect(signedOut.authenticated).toBe(false);
      expect(signedOut.avatarDataUrl).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("drops late avatar fetch after logout without recreating avatar-cache.json, retries transient /api/account/me errors, and blocks localhost avatars", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openkino-platform-avatar-race-"));
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2f0AAAAASUVORK5CYII=",
      "base64",
    );
    let meCalls = 0;
    let resolveAvatarFetch!: (res: Response) => void;
    const avatarFetchStarted = new Promise<void>(resolve => {
      resolveAvatarFetch = () => resolve();
    });
    let releaseAvatar!: (res: Response) => void;
    const avatarResponsePromise = new Promise<Response>(resolve => {
      releaseAvatar = resolve;
    });
    try {
      const fakeFetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith("/api/auth/sign-in/email")) {
          return new Response(
            JSON.stringify({
              token: "tok-race",
              user: {
                id: "user-race",
                email: "race@openkino.app",
                name: "Race User",
                image: "https://127.0.0.1/ssrf.png",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/account/wallet")) {
          return new Response(JSON.stringify({ wallet: { available: 100, reserved: 0 } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/auth/get-session")) {
          return new Response(
            JSON.stringify({
              user: { id: "user-race", email: "race@openkino.app", name: "Race User", image: null },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/api/account/me")) {
          meCalls += 1;
          if (meCalls === 1) {
            return new Response(JSON.stringify({ error: "temporary_unavailable" }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(
            JSON.stringify({
              user: {
                id: "user-race",
                email: "race@openkino.app",
                name: "Race User",
                image: "https://lh3.googleusercontent.com/a/late-avatar=s96-c",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url === "https://lh3.googleusercontent.com/a/late-avatar=s96-c") {
          resolveAvatarFetch(new Response());
          return avatarResponsePromise;
        }
        if (url.endsWith("/api/auth/sign-out")) {
          return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }) as typeof fetch;

      const svc = new PlatformService(dir, {} as never, passThroughCipher, fakeFetch, {
        origin: "http://127.0.0.1:4321",
        development: true,
        openExternal: async () => {},
      });
      svc.edgeRetryMs = 0;

      // Localhost/loopback avatar URL is rejected immediately on login
      const login = await svc.authenticate({ action: "login", email: "race@openkino.app", password: "password12345" });
      expect(login.avatarUrl).toBeUndefined();

      // First account call hits transient 503 on /api/account/me; must NOT suppress future refresh
      const first = await svc.command({ action: "account" });
      expect(first.avatarUrl).toBeUndefined();
      expect(meCalls).toBe(1);

      // Second account call retries /api/account/me and starts slow avatar fetch
      const secondPromise = svc.command({ action: "account" });
      await avatarFetchStarted;
      // Logout while avatar fetch is still in flight
      await svc.authenticate({ action: "logout" });
      releaseAvatar(new Response(pngBytes, { status: 200, headers: { "Content-Type": "image/png" } }));
      await secondPromise.catch(() => undefined);
      await new Promise(resolve => setTimeout(resolve, 30));

      // Neither in-memory cache nor avatar-cache.json on disk may be repopulated after logout
      const { existsSync } = await import("node:fs");
      expect(existsSync(join(dir, "avatar-cache.json"))).toBe(false);
      expect(existsSync(join(dir, "avatar-cache.json.tmp"))).toBe(false);
      expect(meCalls).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
