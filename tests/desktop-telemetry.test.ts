import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DesktopTelemetry,
  RENDERER_TELEMETRY_EVENTS,
  hashDesktopUserId,
  sanitizeTelemetryProperties,
} from "../apps/desktop/main/app/telemetry";
import { SettingsStore } from "../apps/desktop/main/generation/providers";

interface RecordedRequest {
  url: string;
  body: {
    event: string;
    distinct_id: string;
    properties: Record<string, unknown>;
    timestamp: string;
  };
}

function makeRecorder() {
  const requests: RecordedRequest[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({
      url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    return new Response(JSON.stringify({ status: 1 }), { status: 200 });
  }) as typeof fetch;
  return { requests, fetchImpl };
}

describe("DesktopTelemetry", () => {
  it("persists an anonymous desktop-<uuid> installation ID and fires desktop_first_launch only once", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-telemetry-"));
    try {
      const first = makeRecorder();
      const t1 = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        isSignedIn: () => false,
        fetch: first.fetchImpl,
        env: {},
      });
      expect(t1.isFirstLaunch).toBe(true);
      expect(t1.anonymousId).toMatch(/^desktop-[0-9a-f-]{36}$/i);
      const saved = fs.readFileSync(path.join(dir, "telemetry-id"), "utf8").trim();
      expect(saved).toBe(t1.anonymousId);

      t1.captureStartup();
      expect(first.requests.map((r) => r.body.event)).toEqual([
        "desktop_first_launch",
        "desktop_opened",
      ]);
      expect(first.requests[0].url).toBe("https://desktop.openkino.app/ph/e");
      expect(first.requests[0].body.distinct_id).toBe(t1.anonymousId);
      expect(first.requests[0].body.properties).toMatchObject({
        surface: "desktop",
        app_version: "0.1.0",
        os_platform: process.platform,
        os_arch: process.arch,
        signed_in: false,
      });
      expect(JSON.stringify(first.requests)).not.toContain("phc_");

      const second = makeRecorder();
      const t2 = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        fetch: second.fetchImpl,
        env: {},
      });
      expect(t2.isFirstLaunch).toBe(false);
      expect(t2.anonymousId).toBe(t1.anonymousId);
      t2.captureStartup();
      expect(second.requests.map((r) => r.body.event)).toEqual(["desktop_opened"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks all sends when opted out via setting or OPENKINO_TELEMETRY=0", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-telemetry-optout-"));
    try {
      let enabled = false;
      const rec = makeRecorder();
      const telemetry = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => enabled,
        fetch: rec.fetchImpl,
        env: {},
      });
      telemetry.captureStartup();
      telemetry.capture("project_created");
      telemetry.captureRendererEvent("home_banner_clicked", { banner_id: "b1", cta_type: "try_model" });
      telemetry.identifyUser("user-123");
      expect(rec.requests).toHaveLength(0);

      enabled = true;
      const envBlocked = makeRecorder();
      const telemetryEnvOff = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        fetch: envBlocked.fetchImpl,
        env: { OPENKINO_TELEMETRY: "0" },
      });
      telemetryEnvOff.captureStartup();
      telemetryEnvOff.capture("generation_submitted", { kind: "image" });
      expect(envBlocked.requests).toHaveLength(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("strips sensitive property keys, drops non-primitives, and caps string lengths to 120 chars", () => {
    const longValue = "a".repeat(200);
    const cleaned = sanitizeTelemetryProperties({
      prompt: "secret user prompt",
      userPromptText: "also stripped",
      text: "raw note body",
      email: "alice@example.com",
      apiKey: "sk-live-secret",
      secretToken: "tok_123",
      filePath: "/Users/alice/video.mp4",
      file: "secret.mov",
      ctaUrl: "https://private.example/secret",
      cookieHeader: "sid=abc",
      nested: { a: 1 },
      list: ["x", "y"],
      badNum: Number.NaN,
      infNum: Number.POSITIVE_INFINITY,
      kind: "video",
      duration_ms: 1420,
      ok: true,
      model: longValue,
    });

    expect(cleaned).toEqual({
      kind: "video",
      duration_ms: 1420,
      ok: true,
      model: "a".repeat(120),
    });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-telemetry-sanitize-"));
    try {
      const rec = makeRecorder();
      const telemetry = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        isSignedIn: () => true,
        fetch: rec.fetchImpl,
        env: {},
      });
      telemetry.capture("generation_submitted", {
        kind: "image",
        prompt: "never leak this",
        email: "user@example.com",
        apiKey: "sk-123",
        filePath: "/tmp/secret.png",
        surface: "spoofed",
      });
      expect(rec.requests).toHaveLength(1);
      const props = rec.requests[0].body.properties;
      expect(props.kind).toBe("image");
      expect(props.surface).toBe("desktop");
      expect(props.signed_in).toBe(true);
      expect(props).not.toHaveProperty("prompt");
      expect(props).not.toHaveProperty("email");
      expect(props).not.toHaveProperty("apiKey");
      expect(props).not.toHaveProperty("filePath");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("hashes userId on identifyUser and prefers server analyticsDistinctId without leaking raw IDs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-telemetry-id-"));
    try {
      const rec = makeRecorder();
      const telemetry = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        isSignedIn: () => true,
        fetch: rec.fetchImpl,
        env: {},
      });
      const rawUserId = "usr_sensitive_98765";
      telemetry.identifyUser(rawUserId);
      const expectedHash = hashDesktopUserId(rawUserId);
      expect(telemetry.distinctId).toBe(expectedHash);
      expect(expectedHash).not.toContain(rawUserId);
      expect(rec.requests).toHaveLength(1);
      expect(rec.requests[0].body.event).toBe("$identify");
      expect(rec.requests[0].body.distinct_id).toBe(expectedHash);
      expect(rec.requests[0].body.properties.$anon_distinct_id).toBe(telemetry.anonymousId);

      telemetry.identifyUser(rawUserId, "srv_salted_distinct_id");
      expect(telemetry.distinctId).toBe("srv_salted_distinct_id");
      telemetry.capture("project_created");
      expect(rec.requests.at(-1)?.body.distinct_id).toBe("srv_salted_distinct_id");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("allows only allowlisted UI events through captureRendererEvent", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-telemetry-ui-"));
    try {
      const rec = makeRecorder();
      const telemetry = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        fetch: rec.fetchImpl,
        env: {},
      });

      for (const event of RENDERER_TELEMETRY_EVENTS) {
        expect(telemetry.captureRendererEvent(event, { view: "canvas" })).toBe(true);
      }
      expect(rec.requests.map((r) => r.body.event)).toEqual([...RENDERER_TELEMETRY_EVENTS]);

      expect(telemetry.captureRendererEvent("arbitrary_event", { foo: "bar" })).toBe(false);
      expect(telemetry.captureRendererEvent("desktop_first_launch")).toBe(false);
      expect(telemetry.captureRendererEvent(123)).toBe(false);
      expect(rec.requests).toHaveLength(RENDERER_TELEMETRY_EVENTS.length);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never throws when network requests reject, return 500, or throw synchronously", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-telemetry-net-"));
    try {
      const rejecting = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        fetch: (async () => {
          throw new Error("ECONNREFUSED");
        }) as typeof fetch,
        env: {},
      });
      expect(() => rejecting.capture("desktop_opened")).not.toThrow();

      const syncThrowing = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        fetch: (() => {
          throw new Error("sync failure");
        }) as typeof fetch,
        env: {},
      });
      expect(() => syncThrowing.capture("desktop_opened")).not.toThrow();

      const http500 = new DesktopTelemetry({
        dataRoot: dir,
        appVersion: "0.1.0",
        isEnabled: () => true,
        fetch: (async () => new Response("server error", { status: 500 })) as typeof fetch,
        env: {},
      });
      expect(() => http500.capture("desktop_opened")).not.toThrow();

      // Let microtasks flush so any unhandled rejection would surface in vitest.
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists telemetryEnabled in SettingsStore with default true", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkino-settings-telemetry-"));
    const secrets = {
      encryptString: (value: string) => Buffer.from(value, "utf8"),
      decryptString: (buf: Buffer) => buf.toString("utf8"),
    };
    try {
      const file = path.join(dir, "settings.json");
      const store = new SettingsStore(file, secrets);
      const initial = await store.load();
      expect(initial.telemetryEnabled).toBe(true);
      expect(store.telemetryEnabled()).toBe(true);

      const disabled = await store.save({ telemetryEnabled: false });
      expect(disabled.telemetryEnabled).toBe(false);
      expect(store.telemetryEnabled()).toBe(false);

      // Other settings saves preserve telemetryEnabled.
      const afterOtherSave = await store.save({ imageModel: "fal-ai/flux/schnell" });
      expect(afterOtherSave.telemetryEnabled).toBe(false);

      const reloaded = new SettingsStore(file, secrets);
      const loaded = await reloaded.load();
      expect(loaded.telemetryEnabled).toBe(false);
      expect(reloaded.telemetryEnabled()).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
