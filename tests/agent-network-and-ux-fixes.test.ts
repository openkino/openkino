import { describe, expect, it, vi } from "vitest";
import { agentNetworkEnvironment, embeddedAgentNetworkEnvironment } from "../apps/desktop/main/agent/agent-network";
import { createPiProviderFetch, isTransientPreResponseError } from "../apps/desktop/main/agent/pi-network";
import { promptMentionQuery } from "../apps/desktop/renderer/generation/prompt-editor-model";
import { modelVendor } from "../packages/shared/models/generation-model-groups";
import { openkinoCloud } from "../packages/shared/ipc/openkino-cloud";
import { promptDocumentFromText } from "../packages/shared/media/prompt-document";

describe("Cloud Agent network resilience (ECONNRESET + proxy resolution)", () => {
  it("resolves system HTTP proxy even when ALL_PROXY=socks5 is inherited and handles multi-entry PAC strings", async () => {
    const env = await embeddedAgentNetworkEnvironment(
      async () => "SOCKS5 127.0.0.1:15235; PROXY 127.0.0.1:15236",
      { ALL_PROXY: "socks5://127.0.0.1:15235" },
    );
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:15236");
    expect(env.HTTP_PROXY).toBe("http://127.0.0.1:15236");
    expect(env.NO_PROXY).toContain("127.0.0.1");
  });

  it("keeps explicit HTTPS_PROXY without calling resolveProxy", async () => {
    const resolve = vi.fn(async () => "PROXY 127.0.0.1:9999");
    const env = await agentNetworkEnvironment("https://desktop.openkino.app", resolve, {
      HTTPS_PROXY: "http://127.0.0.1:8080",
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:8080");
  });

  it("retries transient pre-response TLS ECONNRESET and succeeds on retry", async () => {
    const tlsErr = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(
        new Error("Client network socket disconnected before secure TLS connection was established"),
        { code: "ECONNRESET" },
      ),
    });
    expect(isTransientPreResponseError(tlsErr)).toBe(true);

    let calls = 0;
    const rawFetch = vi.fn(async () => {
      calls++;
      if (calls === 1) throw tlsErr;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const wrapped = createPiProviderFetch({
      providerOrigin: "https://desktop.openkino.app",
      token: "ok_live_testtoken1234567890",
      rawFetch,
      maxRetries: 2,
      baseDelayMs: 1,
    });
    const res = await wrapped("https://desktop.openkino.app/v1/chat/completions", { method: "POST" });
    expect(res.status).toBe(200);
    expect(calls).toBe(2);
  });

  it("does not retry AbortError, redirects, or non-provider token leaks", async () => {
    const abortErr = Object.assign(new Error("Request aborted"), { name: "AbortError" });
    expect(isTransientPreResponseError(abortErr)).toBe(false);

    const rawFetch = vi.fn(async () => new Response(null, { status: 302 })) as unknown as typeof fetch;
    const wrapped = createPiProviderFetch({
      providerOrigin: "https://desktop.openkino.app",
      token: "ok_live_secret1234567890",
      rawFetch,
      maxRetries: 2,
      baseDelayMs: 1,
    });
    await expect(wrapped("https://desktop.openkino.app/v1/chat/completions")).rejects.toThrow("Blocked unexpected HTTP redirect");
    expect(rawFetch).toHaveBeenCalledTimes(1);

    await expect(
      wrapped("https://evil.example.com/steal", { headers: { Authorization: "Bearer ok_live_secret1234567890" } }),
    ).rejects.toThrow("Blocked provider token transmission");
  });
});

describe("Agent @ mention full-width IME support", () => {
  it("triggers mention query for both half-width @ and full-width ＠", () => {
    const half = promptDocumentFromText("将 @视频");
    expect(promptMentionQuery(half, { anchor: 5, focus: 5 }, true)).toEqual({
      start: 2,
      end: 5,
      query: "视频",
    });

    const full = promptDocumentFromText("将 ＠视频");
    expect(promptMentionQuery(full, { anchor: 5, focus: 5 }, true)).toEqual({
      start: 2,
      end: 5,
      query: "视频",
    });

    // Email addresses remain ignored in Agent composer.
    const email = promptDocumentFromText("test@example.com");
    expect(promptMentionQuery(email, { anchor: 16, focus: 16 }, true)).toBeUndefined();
  });
});

describe("OpenKino Cloud chat models (Claude Opus 5.5 + vendor icons)", () => {
  it("includes Claude Opus 5.5 and maps every chat model to a vendor logo key", () => {
    const chatModels = openkinoCloud.defaultChatModels;
    expect(chatModels.some(m => m.id === "claude-opus-5-5" && m.name === "Claude Opus 5.5")).toBe(true);

    const missingVendors = chatModels.filter(m => !modelVendor(m.id, m.name)).map(m => m.id);
    expect(missingVendors).toEqual([]);

    expect(modelVendor("claude-opus-5-5", "Claude Opus 5.5")?.key).toBe("anthropic");
    expect(modelVendor("gpt-6.2-astra", "GPT-6.2 Astra")?.key).toBe("openai");
    expect(modelVendor("gemini-4-carbon", "Gemini 4 Carbon")?.key).toBe("google");
    expect(modelVendor("deepseek-v4.1-flash", "DeepSeek V4.1 Flash")?.key).toBe("deepseek");
    expect(modelVendor("qwen4-max", "Qwen 4 Max")?.key).toBe("qwen");
    expect(modelVendor("grok-4.7", "Grok 4.7")?.key).toBe("xai");
    expect(modelVendor("kimi-k3", "Kimi K3")?.key).toBe("kimi");
    expect(modelVendor("glm-5.3", "GLM 5.3")?.key).toBe("zhipu");
    expect(modelVendor("minimax-m4", "MiniMax M4")?.key).toBe("minimax");
  });
});
