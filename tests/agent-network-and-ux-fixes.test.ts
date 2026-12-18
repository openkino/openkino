import { createServer } from 'node:http';
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { agentNetworkEnvironment, embeddedAgentNetworkEnvironment } from '../apps/desktop/main/agent/agent-network';
import { createPiProviderFetch } from '../apps/desktop/main/agent/pi-network';
import { agentViewFocus, initialAgentViewFocus } from '../apps/desktop/renderer/agent-chat/agent-view-focus';
import { promptMentionQuery } from '../apps/desktop/renderer/generation/prompt-editor-model';
import { modelVendor } from '../packages/shared/models/generation-model-groups';
import { openkinoCloud } from '../packages/shared/ipc/openkino-cloud';
import { promptDocumentFromText } from '../packages/shared/media/prompt-document';

describe('Cloud Agent network resilience (ECONNRESET + proxy resolution)', () => {
  it('resolves system HTTP proxy even when ALL_PROXY=socks5 is inherited and handles multi-entry PAC strings', async () => {
    const env = await embeddedAgentNetworkEnvironment(async () => 'SOCKS5 127.0.0.1:15235; PROXY 127.0.0.1:15236', {
      ALL_PROXY: 'socks5://127.0.0.1:15235',
    });
    expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:15236');
    expect(env.HTTP_PROXY).toBe('http://127.0.0.1:15236');
    expect(env.NO_PROXY).toContain('127.0.0.1');
  });

  it('keeps explicit HTTPS_PROXY without calling resolveProxy', async () => {
    const resolve = vi.fn(async () => 'PROXY 127.0.0.1:9999');
    const env = await agentNetworkEnvironment('https://desktop.openkino.app', resolve, {
      HTTPS_PROXY: 'http://127.0.0.1:8080',
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:8080');
  });

  it('submits a model POST only once when the server disconnects after receipt', async () => {
    const received: string[] = [];
    const server = createServer(req => {
      void (async () => {
        let body = '';
        for await (const chunk of req) body += chunk;
        received.push(body);
        req.socket.destroy();
      })();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP address');
      const providerOrigin = `http://127.0.0.1:${address.port}`;
      const wrapped = createPiProviderFetch({ providerOrigin, token: 'test', rawFetch: fetch });
      await expect(wrapped(providerOrigin, { method: 'POST', body: 'model input' })).rejects.toThrow();
      expect(received).toEqual(['model input']);
    } finally {
      server.close();
    }
  });

  it('preserves cancellation and never reuses a consumed streaming request', async () => {
    const providerOrigin = 'https://desktop.openkino.app';
    const controller = new AbortController();
    const request = new Request(providerOrigin, {
      method: 'POST',
      signal: controller.signal,
      body: new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('prompt'));
          c.close();
        },
      }),
      duplex: 'half',
    } as RequestInit);
    const rawFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(await (input as Request).text()).toBe('prompt');
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    });
    const wrapped = createPiProviderFetch({ providerOrigin, token: 'test', rawFetch: rawFetch });
    await expect(wrapped(request)).rejects.toThrow('socket hang up');
    expect(rawFetch).toHaveBeenCalledTimes(1);
    controller.abort();
    const cancelled = createPiProviderFetch({ providerOrigin, token: 'test', rawFetch: fetch });
    await expect(cancelled(providerOrigin, { method: 'POST', signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('blocks redirects and non-provider token leaks', async () => {
    const rawFetch = vi.fn(async () => new Response(null, { status: 302 })) as unknown as typeof fetch;
    const wrapped = createPiProviderFetch({
      providerOrigin: 'https://desktop.openkino.app',
      token: 'ok_live_secret1234567890',
      rawFetch,
    });
    await expect(wrapped('https://desktop.openkino.app/v1/chat/completions')).rejects.toThrow(
      'Blocked unexpected HTTP redirect',
    );
    expect(rawFetch).toHaveBeenCalledTimes(1);

    await expect(
      wrapped('https://evil.example.com/steal', { headers: { Authorization: 'Bearer ok_live_secret1234567890' } }),
    ).rejects.toThrow('Blocked provider token transmission');
  });
});

describe('Agent @ mention full-width IME support', () => {
  it('triggers mention query for both half-width @ and full-width ＠', () => {
    const half = promptDocumentFromText('将 @视频');
    expect(promptMentionQuery(half, { anchor: 5, focus: 5 }, true)).toEqual({
      start: 2,
      end: 5,
      query: '视频',
    });

    const full = promptDocumentFromText('将 ＠视频');
    expect(promptMentionQuery(full, { anchor: 5, focus: 5 }, true)).toEqual({
      start: 2,
      end: 5,
      query: '视频',
    });

    // Email addresses remain ignored in Agent composer.
    const email = promptDocumentFromText('test@example.com');
    expect(promptMentionQuery(email, { anchor: 16, focus: 16 }, true)).toBeUndefined();
  });
});

describe('OpenKino Cloud chat models (Claude Opus 5.5 + vendor icons)', () => {
  it('includes Claude Opus 5.5 and maps every chat model to a vendor logo key', () => {
    const chatModels = openkinoCloud.defaultChatModels;
    expect(chatModels.some(m => m.id === 'claude-opus-5-5' && m.name === 'Claude Opus 5.5')).toBe(true);

    const missingVendors = chatModels.filter(m => !modelVendor(m.id, m.name)).map(m => m.id);
    expect(missingVendors).toEqual([]);

    expect(modelVendor('claude-opus-5-5', 'Claude Opus 5.5')?.key).toBe('anthropic');
    expect(modelVendor('gpt-6.2-astra', 'GPT-6.2 Astra')?.key).toBe('openai');
    expect(modelVendor('gemini-4-carbon', 'Gemini 4 Carbon')?.key).toBe('google');
    expect(modelVendor('deepseek-v4.1-flash', 'DeepSeek V4.1 Flash')?.key).toBe('deepseek');
    expect(modelVendor('qwen4-max', 'Qwen 4 Max')?.key).toBe('qwen');
    expect(modelVendor('grok-4.7', 'Grok 4.7')?.key).toBe('xai');
    expect(modelVendor('kimi-k3', 'Kimi K3')?.key).toBe('kimi');
    expect(modelVendor('glm-5.3', 'GLM 5.3')?.key).toBe('zhipu');
    expect(modelVendor('minimax-m4', 'MiniMax M4')?.key).toBe('minimax');
  });
});

describe('Project-local editor focus', () => {
  it('leaves the editor when a different project takes the foreground', () => {
    const editor = agentViewFocus(initialAgentViewFocus, { type: 'touch', surface: 'editor', nodeId: 'same' });
    expect(editor.openEdit).toBe('same');
    expect(agentViewFocus(editor, { type: 'idle' }).openEdit).toBe('same');
    expect(agentViewFocus(editor, { type: 'projectChanged' })).toEqual(initialAgentViewFocus);
  });

  it('does not carry editor dismissal into the next project', () => {
    const touched = agentViewFocus(initialAgentViewFocus, { type: 'touch', surface: 'editor', nodeId: 'same' });
    const dismissed = agentViewFocus(touched, { type: 'close' });
    expect(agentViewFocus(dismissed, { type: 'reveal', nodeId: 'same' }).openEdit).toBeUndefined();
    const next = agentViewFocus(dismissed, { type: 'projectChanged' });
    expect(next).toEqual(initialAgentViewFocus);
    expect(agentViewFocus(next, { type: 'reveal', nodeId: 'same' }).openEdit).toBe('same');
  });
});
