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
      const login = await svc.authenticate({ action: "login", email: "qiyuan@openkino.app", password: "password12345" });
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
});
