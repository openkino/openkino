import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  isPrivateOrReservedIp,
  maskApiKeyHint,
  normalizeCustomBaseUrl,
  parseByokModelId,
  validateSafeBaseUrl,
  byokService,
} from "../packages/shared/ipc/byok";
import { openkinoCatalog } from "../packages/shared/models/openkino-catalog";
import { openkinoModelSpec } from "../packages/shared/models/openkino-models";
import { AGENT_SOURCE_OPTIONS } from "../packages/shared/ipc/agent-source-options";
import {
  PLATFORM_TOPUP_PACKS,
  formatPlatformCredits,
  formatPlatformUsd,
  platformCommandSchema,
  platformDisplayCredits,
} from "../packages/shared/ipc/platform";
import {
  GENERATION_MODELS,
  generationModel,
  generationPreflightIssue,
  providerRequestPlan,
} from "../packages/shared/models/generation-ui";
import { assertByokUrlAllowed, byokFetch, redactSecrets } from "../apps/desktop/main/generation/byok-door";
import { ByokMediaClient, testByokConnection } from "../apps/desktop/main/generation/byok-client";
import { startByokLocalProxy } from "../apps/desktop/main/generation/byok-proxy";
import { SettingsStore } from "../apps/desktop/main/generation/providers";
import { LocalCipher, type KeyProtector } from "../apps/desktop/main/app/local-cipher";
import { redactFeedbackText } from "../apps/desktop/main/app/feedback-bundle";

function makeMockProtector(): KeyProtector {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`SEALED:${plain}`, "utf8"),
    decryptString: (buf) => buf.toString("utf8").replace(/^SEALED:/, ""),
  };
}

describe("BYOK URL, IP, and outbound security door", () => {
  it("normalizes custom OpenAI-compatible base URLs", () => {
    expect(normalizeCustomBaseUrl("https://api.example.com/v1/chat/completions")).toBe("https://api.example.com/v1");
    expect(normalizeCustomBaseUrl("https://api.example.com/v1/models/")).toBe("https://api.example.com/v1");
    expect(normalizeCustomBaseUrl("http://127.0.0.1:11434/v1/")).toBe("http://127.0.0.1:11434/v1");
  });

  it("blocks private, loopback, CGNAT, metadata, and IPv4-mapped IPv6 addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.0.5",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "fc00::1",
      "fe80::1",
    ]) {
      expect(isPrivateOrReservedIp(ip), `expected ${ip} to be private/reserved`).toBe(true);
    }
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);
    expect(isPrivateOrReservedIp("1.1.1.1")).toBe(false);
    expect(isPrivateOrReservedIp("2606:4700:4700::1111")).toBe(false);
  });

  it("validates base URLs: allows https and loopback http, rejects remote http, private IP literals, credentials, and openfilm.dev", () => {
    expect(validateSafeBaseUrl("https://api.example.com/v1").ok).toBe(true);
    expect(validateSafeBaseUrl("http://127.0.0.1:11434/v1").ok).toBe(true);
    expect(validateSafeBaseUrl("http://localhost:11434/v1").ok).toBe(true);

    expect(validateSafeBaseUrl("http://api.example.com/v1").ok).toBe(false);
    expect(validateSafeBaseUrl("https://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateSafeBaseUrl("https://10.0.0.2/v1").ok).toBe(false);
    expect(validateSafeBaseUrl("https://user:pass@api.example.com/v1").ok).toBe(false);
    expect(validateSafeBaseUrl("https://openfilm.dev/v1").ok).toBe(false);
    expect(validateSafeBaseUrl("https://api.openfilm.dev/v1").ok).toBe(false);
    expect(validateSafeBaseUrl("file:///etc/passwd").ok).toBe(false);
  });

  it("enforces 1-to-1 key-to-host binding for built-in services", async () => {
    await expect(
      assertByokUrlAllowed({ service: "openkino", targetUrl: "https://desktop.openkino.app/v1/models" }),
    ).resolves.toBeInstanceOf(URL);

    await expect(
      assertByokUrlAllowed({ service: "openkino", targetUrl: "https://openrouter.ai/api/v1/models" }),
    ).rejects.toThrow(/not allowed/i);

    await expect(
      assertByokUrlAllowed({ service: "openrouter", targetUrl: "https://evil.example.com/v1/models" }),
    ).rejects.toThrow(/not allowed/i);

    await expect(
      assertByokUrlAllowed({ service: "fal", targetUrl: "https://fal.run/openrouter/router/openai/v1/models" }),
    ).resolves.toBeInstanceOf(URL);
  });

  it("blocks DNS rebinding / SSRF to private IPs before fetch is ever invoked", async () => {
    let fetchCalled = false;
    await expect(
      byokFetch({
        service: "openai-compatible",
        url: "https://rebind.attacker.example/v1/models",
        customBaseUrl: "https://rebind.attacker.example/v1",
        apiKey: "sk-secret-key-999999",
        dnsLookup: async () => ["169.254.169.254"],
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response("ok");
        },
      }),
    ).rejects.toThrow(/private or reserved IP/i);
    expect(fetchCalled).toBe(false);
  });

  it("enforces redirect: 'manual' and rejects 3xx responses to prevent redirect key theft", async () => {
    let capturedRedirect: RequestRedirect | undefined;
    await expect(
      byokFetch({
        service: "openkino",
        url: "https://desktop.openkino.app/v1/models",
        apiKey: "ok_live_redirect_secret_1234",
        fetchImpl: async (_url, init) => {
          capturedRedirect = init?.redirect;
          return new Response(null, { status: 302, headers: { Location: "https://evil.example/steal" } });
        },
      }),
    ).rejects.toThrow(/unexpected HTTP redirect/i);
    expect(capturedRedirect).toBe("manual");
  });

  it("attaches Authorization: Key for fal.ai and Authorization: Bearer for others, and redacts leaked secrets on error", async () => {
    let falAuth = "";
    await byokFetch({
      service: "fal",
      url: "https://fal.run/openrouter/router/openai/v1/models",
      apiKey: "falid123:abcdef9876543210",
      fetchImpl: async (_url, init) => {
        falAuth = new Headers(init?.headers).get("Authorization") ?? "";
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      },
    });
    expect(falAuth).toBe("Key falid123:abcdef9876543210");

    let openkinoAuth = "";
    await byokFetch({
      service: "openkino",
      url: "https://desktop.openkino.app/v1/models",
      apiKey: "ok_live_bearer_secret_5555",
      fetchImpl: async (_url, init) => {
        openkinoAuth = new Headers(init?.headers).get("Authorization") ?? "";
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      },
    });
    expect(openkinoAuth).toBe("Bearer ok_live_bearer_secret_5555");

    const rawSecret = "my-unique-byok-token-987654";
    await expect(
      byokFetch({
        service: "openkino",
        url: "https://desktop.openkino.app/v1/models",
        apiKey: rawSecret,
        fetchImpl: async () => {
          throw new Error(`network failure with token ${rawSecret} and Key abcd12:efgh3456`);
        },
      }),
    ).rejects.toThrow(/\[REDACTED\]/);

    const scrubbed = redactSecrets(`failed with ${rawSecret} and Key abcd12:efgh3456`, [rawSecret]);
    expect(scrubbed).not.toContain(rawSecret);
    expect(scrubbed).not.toContain("abcd12:efgh3456");

    const fbScrubbed = redactFeedbackText(`Key abcd12:efgh3456 token=${rawSecret}`, [rawSecret]);
    expect(fbScrubbed).not.toContain(rawSecret);
    expect(fbScrubbed).not.toContain("abcd12:efgh3456");
  });
});

describe("BYOK SettingsStore encryption, zero-readback, and rollback compatibility", () => {
  it("encrypts keys at rest, exposes only configured flags and last-4 hints, and syncs legacy falKey for rollback", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-byok-settings-"));
    try {
      const cipher = new LocalCipher(path.join(dir, "local.key"), makeMockProtector());
      const settingsFile = path.join(dir, "settings.json");
      const store = new SettingsStore(settingsFile, cipher);
      await store.load();

      const openkinoSecret = "ok_live_super_secret_8765";
      const falSecret = "falkey001:secretvalue4321";
      const saved = await store.save({
        byokKeys: { openkino: openkinoSecret, fal: falSecret },
        byokCustomBaseUrl: "http://127.0.0.1:11434/v1/chat/completions",
        agentModelRoute: "fal",
      });

      // Renderer-facing ProviderSettings never contains plaintext or ciphertext.
      const serializedResult = JSON.stringify(saved);
      expect(serializedResult).not.toContain(openkinoSecret);
      expect(serializedResult).not.toContain(falSecret);
      expect(saved.hasFalKey).toBe(true);
      expect(saved.byokConfigured).toEqual({ openkino: true, fal: true });
      expect(saved.byokKeyHints).toEqual({
        openkino: maskApiKeyHint(openkinoSecret),
        fal: maskApiKeyHint(falSecret),
      });
      expect(saved.byokCustomBaseUrl).toBe("http://127.0.0.1:11434/v1");
      expect(saved.agentModelRoute).toBe("fal");

      // Disk file contains no plaintext keys and preserves legacy encryptedKey for rollback to pre-byok-v1.
      const diskRaw = fs.readFileSync(settingsFile, "utf8");
      expect(diskRaw).not.toContain(openkinoSecret);
      expect(diskRaw).not.toContain(falSecret);
      const diskJson = JSON.parse(diskRaw);
      expect(typeof diskJson.encryptedKey).toBe("string");
      expect(diskJson.encryptedKey).toBe(diskJson.encryptedByokKeys.fal);

      // Main-process-only decryption works across reload.
      const reloaded = new SettingsStore(settingsFile, cipher);
      await reloaded.load();
      expect(reloaded.byokKey("openkino")).toBe(openkinoSecret);
      expect(reloaded.byokKey("fal")).toBe(falSecret);
      expect(reloaded.key()).toBe(falSecret);
      expect(reloaded.activeSecrets()).toContain(openkinoSecret);
      expect(reloaded.activeSecrets()).toContain(falSecret);

      // Clearing fal clears both encryptedByokKeys.fal and legacy encryptedKey.
      const afterClear = await reloaded.save({ byokKeys: { fal: null } });
      expect(afterClear.hasFalKey).toBe(false);
      expect(afterClear.byokConfigured?.fal).toBeUndefined();
      expect(reloaded.key()).toBeUndefined();

      // Unsafe custom base URLs are rejected at save time.
      await expect(
        reloaded.save({ byokCustomBaseUrl: "http://remote.example.com/v1" }),
      ).rejects.toThrow(/https/i);
      await expect(
        reloaded.save({ byokCustomBaseUrl: "https://openfilm.dev/v1" }),
      ).rejects.toThrow(/openfilm\.dev/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("BYOK connection test and media client isolation", () => {
  it("runs zero-cost connection tests and redacts keys from error responses", async () => {
    const okResult = await testByokConnection({
      service: "openkino",
      apiKey: "ok_live_valid_1234",
      fetchImpl: async () => new Response(JSON.stringify({ data: [{ id: "gpt-4o" }, { id: "claude-sonnet-4-5" }] }), { status: 200 }),
    });
    expect(okResult).toEqual({ ok: true, models: ["gpt-4o", "claude-sonnet-4-5"] });

    const secret = "ok_live_invalid_9999";
    const failResult = await testByokConnection({
      service: "openkino",
      apiKey: secret,
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: `Invalid token ${secret}` } }), { status: 401 }),
    });
    expect(failResult.ok).toBe(false);
    expect(failResult.error).toContain("401");
    expect(failResult.error).not.toContain(secret);
    expect(failResult.error).toContain("[REDACTED]");
  });

  it("downloads BYOK generated media without forwarding the API key and blocks unsafe CDN URLs", async () => {
    expect(parseByokModelId("openkino/gpt-image-2")).toEqual({ service: "openkino", upstreamModel: "gpt-image-2" });

    const seenHeaders: Array<{ url: string; auth: string | null }> = [];
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const client = new ByokMediaClient("openkino", "ok_live_media_key_7777", undefined, {
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        seenHeaders.push({ url, auth: new Headers(init?.headers).get("Authorization") });
        if (url === "https://desktop.openkino.app/v1/images/generations") {
          return new Response(JSON.stringify({ data: [{ url: "https://cdn.example.com/out.png" }] }), { status: 200 });
        }
        return new Response(pngBytes, { status: 200, headers: { "content-type": "image/png" } });
      },
    });

    const handle = await client.submit("openkino/gpt-image-2", { _kind: "image", prompt: "neon alley", count: 1 });
    const outputs = await client.result(handle, "image");
    expect(outputs).toHaveLength(1);
    expect(outputs[0].extension).toBe(".png");
    expect(seenHeaders[0]).toEqual({
      url: "https://desktop.openkino.app/v1/images/generations",
      auth: "Bearer ok_live_media_key_7777",
    });
    expect(seenHeaders[1]).toEqual({
      url: "https://cdn.example.com/out.png",
      auth: null,
    });

    // Unsafe private CDN URL must be blocked.
    const ssrfClient = new ByokMediaClient("openkino", "ok_live_media_key_7777", undefined, {
      fetchImpl: async () => new Response(JSON.stringify({ data: [{ url: "https://169.254.169.254/latest/meta-data" }] }), { status: 200 }),
    });
    await expect(
      ssrfClient.submit("openkino/gpt-image-2", { _kind: "image", prompt: "ssrf", count: 1 }),
    ).rejects.toThrow(/unsafe media URL/i);
  });
});

describe("Phase 2 main-process authenticated BYOK local proxy", () => {
  it("rejects unauthenticated requests, proxies through byokFetch without exposing keys, and redacts upstream echoes", async () => {
    const openkinoKey = "ok_live_proxy_secret_2468";
    const falKey = "falproxy1:secret987654";
    const upstreamCalls: Array<{ url: string; auth: string | null }> = [];
    const proxy = await startByokLocalProxy({
      getApiKey: (svc) => (svc === "openkino" ? openkinoKey : svc === "fal" ? falKey : undefined),
      getCustomBaseUrl: () => undefined,
      getConfiguredServices: () => ["openkino", "fal"],
      getActiveSecrets: () => [openkinoKey, falKey],
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        upstreamCalls.push({ url, auth: new Headers(init?.headers).get("Authorization") });
        if (url.endsWith("/echo-leak")) {
          return new Response(JSON.stringify({ error: `Upstream echoed ${openkinoKey}` }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    try {
      // Unauthenticated request is rejected with 401.
      const unauth = await fetch(`${proxy.url}/byok/status`);
      expect(unauth.status).toBe(401);

      // Authenticated status exposes configured services only, never raw keys.
      const statusRes = await fetch(`${proxy.url}/byok/status`, {
        headers: { "x-openkino-byok-proxy-token": proxy.token },
      });
      expect(statusRes.status).toBe(200);
      const statusText = await statusRes.text();
      expect(statusText).not.toContain(openkinoKey);
      expect(statusText).not.toContain(falKey);
      expect(JSON.parse(statusText).configured).toEqual(["openkino", "fal"]);

      // Authenticated fal proxy uses Authorization: Key header through byokFetch.
      const falRes = await fetch(`${proxy.url}/byok/fal/models`, {
        headers: { "x-openkino-byok-proxy-token": proxy.token },
      });
      expect(falRes.status).toBe(200);
      expect(upstreamCalls[0]).toEqual({
        url: "https://fal.run/openrouter/router/openai/v1/models",
        auth: `Key ${falKey}`,
      });

      // Upstream error echoing key is redacted before returning to Film Studio.
      const leakRes = await fetch(`${proxy.url}/byok/openkino/echo-leak`, {
        headers: { "x-openkino-byok-proxy-token": proxy.token },
      });
      expect(leakRes.status).toBe(400);
      const leakBody = await leakRes.text();
      expect(leakBody).not.toContain(openkinoKey);
      expect(leakBody).toContain("[REDACTED]");

      // Path traversal is rejected.
      const traversal = await fetch(`${proxy.url}/byok/openkino/..%2F..%2Fetc/passwd`, {
        headers: { "x-openkino-byok-proxy-token": proxy.token },
      });
      expect(traversal.status).toBe(400);
    } finally {
      await proxy.close();
    }
  });

  it("binds openkino service to desktop.openkino.app, redacts ok_live_ keys, and polls async image tasks", async () => {
    await expect(
      assertByokUrlAllowed({ service: "openkino", targetUrl: "https://desktop.openkino.app/v1/models" }),
    ).resolves.toBeInstanceOf(URL);
    await expect(
      assertByokUrlAllowed({ service: "openkino", targetUrl: "https://evil.example.com/v1/models" }),
    ).rejects.toThrow(/not allowed/i);

    const okSecret = "ok_live_" + "a1b2c3d4".repeat(6);
    expect(redactSecrets(`Failed using ${okSecret}`)).toBe("Failed using [REDACTED]");

    const calls: Array<{ url: string; auth: string | null; body?: Record<string, unknown> }> = [];
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const client = new ByokMediaClient("openkino", okSecret, undefined, {
      dnsLookup: async () => ["1.1.1.1"],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const auth = new Headers(init?.headers).get("Authorization");
        const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
        calls.push({ url, auth, body });
        if (url === "https://desktop.openkino.app/v1/images/generations") {
          return new Response(JSON.stringify({ id: "ok_task_img_1", task_id: "ok_task_img_1", status: "submitted" }), {
            status: 202,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url === "https://desktop.openkino.app/v1/tasks/ok_task_img_1") {
          return new Response(
            JSON.stringify({ id: "ok_task_img_1", status: "completed", data: [{ url: "https://cdn.openkino.app/out.png" }] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url === "https://cdn.openkino.app/out.png") {
          return new Response(pngBytes, { status: 200, headers: { "Content-Type": "image/png" } });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const handle = await client.submit("openkino/nano-banana-3", {
      _kind: "image",
      prompt: "neon rain",
      count: 1,
      resolution: "4K",
      aspect_ratio: "16:9",
      image_urls: ["data:image/png;base64,AAA", "data:image/png;base64,BBB"],
      background: "transparent",
      thinking_level: "high",
    });
    expect(handle.requestId).toBe("ok_task_img_1");
    expect(calls[0]?.body).toMatchObject({
      model: "nano-banana-3",
      resolution: "4K",
      size: "16:9",
      image_urls: ["data:image/png;base64,AAA", "data:image/png;base64,BBB"],
      background: "transparent",
      thinking_level: "high",
    });
    const st = await client.status(handle);
    expect(st.status).toBe("COMPLETED");
    const outputs = await client.result(handle, "image");
    expect(outputs).toHaveLength(1);
    expect(outputs[0].extension).toBe(".png");
    expect(calls.find((c) => c.url === "https://cdn.openkino.app/out.png")?.auth).toBeNull();
  });

  it("exposes gateway chat models consistently in the BYOK catalog and Agent picker", () => {
    const openkinoModels = byokService("openkino").defaultChatModels;
    const cloudOption = AGENT_SOURCE_OPTIONS.find(o => o.source === "cloud");
    expect(openkinoModels).toHaveLength(openkinoCatalog().data.filter(model=>model.kind === "chat").length);
    expect(new Set(openkinoModels.map(m => m.id)).size).toBe(openkinoModels.length);
    expect(cloudOption?.models).toEqual(openkinoModels.map(m => ({ id: m.id, label: m.name })));
    expect(cloudOption?.models.some(m => m.id === "default")).toBe(false);
    expect(cloudOption?.models.map(m => m.id)).toContain("claude-sonnet-5-5");
    expect(cloudOption?.models.map(m => m.id)).toContain("gpt-6.2-sol");
    expect(cloudOption?.models.map(m => m.id)).toContain("gemini-4-carbon");
    expect(cloudOption?.models.map(m => m.id)).toContain("deepseek-v4.1-flash");
    expect(cloudOption?.models.map(m => m.id)).toContain("minimax-m4");
    for (const llm of openkinoModels) {
      expect(llm.contextWindow).toBeGreaterThan(0);
      expect(llm.maxOutputTokens).toBeGreaterThan(0);
    }
    const svc = byokService("openkino");
    expect(svc.defaultAudioModels).toHaveLength(1);
    expect(svc.defaultAudioModels![0].creditsPerTrack).toBeGreaterThan(0);
  });

  it("exposes all gateway image and video models in the canvas generation registry", () => {
    const svc = byokService("openkino");
    expect(svc.defaultImageModels).toHaveLength(9);
    expect(svc.defaultVideoModels).toHaveLength(8);
    for (const img of svc.defaultImageModels!) {
      const preset = generationModel("image", img.id);
      expect(preset?.provider).toBe("byok");
      expect(preset?.label).toBe(img.name);
      expect(GENERATION_MODELS.some(m => m.id === img.id && m.kind === "image")).toBe(true);
      const cfg = { provider: "byok" as const, model: img.id, ratio: openkinoModelSpec(img.id)!.defaultRatio!, resolution: openkinoModelSpec(img.id)!.defaultResolution, duration: 0, count: 1, mode: "标准" };
      expect(providerRequestPlan("image", cfg)).toEqual({ requests: 1, outputsPerRequest: 1 });
      expect(generationPreflightIssue("image", cfg, "cinematic alley", [], {})).toBeUndefined();
    }
    for (const vid of svc.defaultVideoModels!) {
      const preset = generationModel("video", vid.id);
      expect(preset?.provider).toBe("byok");
      expect(preset?.label).toBe(vid.name);
      expect(GENERATION_MODELS.some(m => m.id === vid.id && m.kind === "video")).toBe(true);
      const cfg = { provider: "byok" as const, model: vid.id, ratio: openkinoModelSpec(vid.id)!.defaultRatio!, resolution: openkinoModelSpec(vid.id)!.defaultResolution, duration: vid.defaultDuration, count: 1, mode: preset!.modes[0] };
      expect(providerRequestPlan("video", cfg)).toEqual({ requests: 1, outputsPerRequest: 1 });
      expect(generationPreflightIssue("video", cfg, "dolly push-in", [], {})).toBeUndefined();
    }
  });

  it("formats OpenKino internal ledger units to 1:1 display credits and USD and validates top-up packIds", () => {
    expect(platformDisplayCredits(1000)).toBe(100);
    expect(formatPlatformCredits(1000, "en")).toBe("100");
    expect(formatPlatformUsd(1000)).toBe("$10.00");
    expect(formatPlatformCredits(8, "en")).toBe("0.8");
    expect(formatPlatformUsd(8)).toBe("$0.08");
    expect(formatPlatformCredits(0, "en")).toBe("0");
    expect(formatPlatformUsd(0)).toBe("$0.00");
    const parsed = platformCommandSchema.parse({
      action: "purchase",
      operationId: "11111111-1111-4111-8111-111111111111",
      packId: "topup-10",
    });
    expect(parsed).toEqual({
      action: "purchase",
      operationId: "11111111-1111-4111-8111-111111111111",
      packId: "topup-10",
    });
    expect(PLATFORM_TOPUP_PACKS).toHaveLength(6);
    for (const pack of PLATFORM_TOPUP_PACKS) {
      expect(pack.displayCredits).toBe(pack.credits / 10);
      expect(pack.amountMinor).toBe(pack.credits);
    }
  });
});
