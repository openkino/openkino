import { describe, expect, it } from 'vitest';
import { parseOpenkinoModelId, openkinoCloud } from '../packages/shared/ipc/openkino-cloud';
import { isPrivateOrReservedIp, validateSafeBaseUrl } from '../apps/desktop/main/generation/media-url';
import { openkinoFetch, redactSecrets } from '../apps/desktop/main/generation/openkino-cloud-request';
import { OpenkinoMediaClient } from '../apps/desktop/main/generation/openkino-cloud-client';
import { openkinoCatalog } from '../packages/shared/models/openkino-catalog';
import { openkinoModelSpec } from '../packages/shared/models/openkino-models';
import { AGENT_SOURCE_OPTIONS } from '../packages/shared/ipc/agent-source-options';
import {
  PLATFORM_TOPUP_PACKS,
  formatPlatformCredits,
  formatPlatformUsd,
  platformCommandSchema,
  platformDisplayCredits,
} from '../packages/shared/ipc/platform';
import {
  GENERATION_MODELS,
  generationModel,
  generationPreflightIssue,
  providerRequestPlan,
} from '../packages/shared/models/generation-ui';

describe('OpenKino session isolation and cloud media', () => {
  it('blocks private, loopback, CGNAT, metadata, and IPv4-mapped IPv6 addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.5',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      'fc00::1',
      'fe80::1',
    ]) {
      expect(isPrivateOrReservedIp(ip), `expected ${ip} to be private/reserved`).toBe(true);
    }
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('validates base URLs: allows https and loopback http, rejects remote http, private IP literals, credentials, and openfilm.dev', () => {
    expect(validateSafeBaseUrl('https://api.example.com/v1').ok).toBe(true);
    expect(validateSafeBaseUrl('http://127.0.0.1:11434/v1').ok).toBe(true);
    expect(validateSafeBaseUrl('http://localhost:11434/v1').ok).toBe(true);

    expect(validateSafeBaseUrl('http://api.example.com/v1').ok).toBe(false);
    expect(validateSafeBaseUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateSafeBaseUrl('https://10.0.0.2/v1').ok).toBe(false);
    expect(validateSafeBaseUrl('https://user:pass@api.example.com/v1').ok).toBe(false);
    expect(validateSafeBaseUrl('https://openfilm.dev/v1').ok).toBe(false);
    expect(validateSafeBaseUrl('https://api.openfilm.dev/v1').ok).toBe(false);
    expect(validateSafeBaseUrl('file:///etc/passwd').ok).toBe(false);
  });

  it("enforces redirect: 'manual' and rejects 3xx responses to prevent redirect key theft", async () => {
    let capturedRedirect: RequestRedirect | undefined;
    await expect(
      openkinoFetch({
        url: 'https://desktop.openkino.app/v1/models',
        sessionToken: 'ok_live_redirect_secret_1234',
        fetchImpl: async (_url, init) => {
          capturedRedirect = init?.redirect;
          return new Response(null, { status: 302, headers: { Location: 'https://evil.example/steal' } });
        },
      }),
    ).rejects.toThrow(/unexpected HTTP redirect/i);
    expect(capturedRedirect).toBe('manual');
  });

  it('downloads OpenKino generated media without forwarding the session token and blocks unsafe CDN URLs', async () => {
    expect(parseOpenkinoModelId('openkino/gpt-image-2')).toEqual({ upstreamModel: 'gpt-image-2' });

    const seenHeaders: Array<{ url: string; auth: string | null }> = [];
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const client = new OpenkinoMediaClient('ok_live_media_key_7777', {
      dnsLookup: async () => ['93.184.216.34'],
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        seenHeaders.push({ url, auth: new Headers(init?.headers).get('Authorization') });
        if (url === 'https://desktop.openkino.app/v1/images/generations') {
          return new Response(JSON.stringify({ data: [{ url: 'https://cdn.example.com/out.png' }] }), { status: 200 });
        }
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      },
    });

    const handle = await client.submit('openkino/gpt-image-2', { _kind: 'image', prompt: 'neon alley', count: 1 });
    const outputs = await client.result(handle, 'image');
    expect(outputs).toHaveLength(1);
    expect(outputs[0].extension).toBe('.png');
    expect(seenHeaders[0]).toEqual({
      url: 'https://desktop.openkino.app/v1/images/generations',
      auth: 'Bearer ok_live_media_key_7777',
    });
    expect(seenHeaders[1]).toEqual({
      url: 'https://cdn.example.com/out.png',
      auth: null,
    });

    // Unsafe private CDN URL must be blocked when fetching media (without dropping submit handle).
    const ssrfClient = new OpenkinoMediaClient('ok_live_media_key_7777', {
      fetchImpl: async () =>
        new Response(JSON.stringify({ id: 'ok_ssrf_1', data: [{ url: 'https://169.254.169.254/latest/meta-data' }] }), {
          status: 200,
        }),
    });
    const ssrfHandle = await ssrfClient.submit('openkino/gpt-image-2', { _kind: 'image', prompt: 'ssrf', count: 1 });
    expect(ssrfHandle.requestId).toBe('ok_ssrf_1');
    await expect(ssrfClient.result(ssrfHandle, 'image')).rejects.toThrow(/unsafe media URL/i);
  });

  it('binds openkino service to desktop.openkino.app, redacts ok_live_ keys, and polls async image tasks', async () => {
    await expect(
      openkinoFetch({
        url: 'https://evil.example.com/v1/models',
        sessionToken: 'mock-session',
        fetchImpl: async () => {
          throw new Error('Unexpected fetch');
        },
      }),
    ).rejects.toThrow(/unexpected origin/i);

    const okSecret = 'ok_live_' + 'a1b2c3d4'.repeat(6);
    expect(redactSecrets(`Failed using ${okSecret}`)).toBe('Failed using [REDACTED]');

    const calls: Array<{ url: string; auth: string | null; body?: Record<string, unknown> }> = [];
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const client = new OpenkinoMediaClient(okSecret, {
      dnsLookup: async () => ['1.1.1.1'],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const auth = new Headers(init?.headers).get('Authorization');
        const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
        calls.push({ url, auth, body });
        if (url === 'https://desktop.openkino.app/v1/images/generations') {
          return new Response(JSON.stringify({ id: 'ok_task_img_1', task_id: 'ok_task_img_1', status: 'submitted' }), {
            status: 202,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://desktop.openkino.app/v1/tasks/ok_task_img_1') {
          return new Response(
            JSON.stringify({
              id: 'ok_task_img_1',
              status: 'completed',
              data: [{ url: 'https://cdn.openkino.app/out.png' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://cdn.openkino.app/out.png') {
          return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
        return new Response('not found', { status: 404 });
      },
    });

    const handle = await client.submit('openkino/nano-banana-3', {
      _kind: 'image',
      prompt: 'neon rain',
      count: 1,
      resolution: '4K',
      aspect_ratio: '16:9',
      image_urls: ['data:image/png;base64,AAA', 'data:image/png;base64,BBB'],
      background: 'transparent',
      thinking_level: 'high',
    });
    expect(handle.requestId).toBe('ok_task_img_1');
    expect(calls[0]?.body).toMatchObject({
      model: 'nano-banana-3',
      resolution: '4K',
      size: '16:9',
      image_urls: ['data:image/png;base64,AAA', 'data:image/png;base64,BBB'],
      background: 'transparent',
      thinking_level: 'high',
    });
    const st = await client.status(handle);
    expect(st.status).toBe('COMPLETED');
    const outputs = await client.result(handle, 'image');
    expect(outputs).toHaveLength(1);
    expect(outputs[0].extension).toBe('.png');
    expect(calls.find(c => c.url === 'https://cdn.openkino.app/out.png')?.auth).toBeNull();
  });

  it('exposes gateway chat models consistently in the OpenKino catalog and Agent picker', () => {
    const openkinoModels = openkinoCloud.defaultChatModels;
    const cloudOption = AGENT_SOURCE_OPTIONS.find(o => o.source === 'cloud');
    expect(openkinoModels).toHaveLength(openkinoCatalog().data.filter(model => model.kind === 'chat').length);
    expect(new Set(openkinoModels.map(m => m.id)).size).toBe(openkinoModels.length);
    expect(cloudOption?.models).toEqual(openkinoModels.map(m => ({ id: m.id, label: m.name })));
    expect(cloudOption?.models.some(m => m.id === 'default')).toBe(false);
    expect(cloudOption?.models.map(m => m.id)).toContain('claude-sonnet-5-5');
    expect(cloudOption?.models.map(m => m.id)).toContain('gpt-6.2-sol');
    expect(cloudOption?.models.map(m => m.id)).toContain('gemini-4-carbon');
    expect(cloudOption?.models.map(m => m.id)).toContain('deepseek-v4.1-flash');
    expect(cloudOption?.models.map(m => m.id)).toContain('minimax-m4');
    for (const llm of openkinoModels) {
      expect(llm.contextWindow).toBeGreaterThan(0);
      expect(llm.maxOutputTokens).toBeGreaterThan(0);
    }
    const svc = openkinoCloud;
    expect(svc.defaultAudioModels.map(m => [m.id, m.unit])).toEqual([
      ['openkino/suno', 'track'],
      ['openkino/suno-sounds', 'track'],
      ['openkino/minimax-speech', '1k_chars'],
      ['openkino/minimax-music-3', 'second'],
      ['openkino/seed-voice', 'second'],
      ['openkino/seed-stems', 'second'],
    ]);
    expect(svc.defaultAudioModels![0].creditsPerTrack).toBeGreaterThan(0);
  });

  it('exposes all gateway image and video models in the canvas generation registry', () => {
    const svc = openkinoCloud;
    expect(svc.defaultImageModels).toHaveLength(9);
    expect(svc.defaultVideoModels).toHaveLength(11);
    for (const img of svc.defaultImageModels!) {
      const preset = generationModel('image', img.id);
      expect(preset?.provider).toBe('openkino');
      expect(preset?.label).toBe(img.name);
      expect(GENERATION_MODELS.some(m => m.id === img.id && m.kind === 'image')).toBe(true);
      const cfg = {
        provider: 'openkino' as const,
        model: img.id,
        ratio: openkinoModelSpec(img.id)!.defaultRatio!,
        resolution: openkinoModelSpec(img.id)!.defaultResolution,
        duration: 0,
        count: 1,
        mode: '标准',
      };
      expect(providerRequestPlan('image', cfg)).toEqual({ requests: 1, outputsPerRequest: 1 });
      expect(generationPreflightIssue('image', cfg, 'cinematic alley', [], {})).toBeUndefined();
    }
    for (const vid of svc.defaultVideoModels!) {
      const preset = generationModel('video', vid.id);
      expect(preset?.provider).toBe('openkino');
      expect(preset?.label).toBe(vid.name);
      expect(GENERATION_MODELS.some(m => m.id === vid.id && m.kind === 'video')).toBe(true);
      const cfg = {
        provider: 'openkino' as const,
        model: vid.id,
        ratio: openkinoModelSpec(vid.id)!.defaultRatio!,
        resolution: openkinoModelSpec(vid.id)!.defaultResolution,
        duration: vid.defaultDuration,
        count: 1,
        mode: preset!.modes[0],
      };
      expect(providerRequestPlan('video', cfg)).toEqual({ requests: 1, outputsPerRequest: 1 });
      if (vid.id === 'openkino/seed-dubbing') {
        expect(generationPreflightIssue('video', cfg, 'dolly push-in', [], {})).toContain('视频配音需要连接一个视频');
      } else {
        expect(generationPreflightIssue('video', cfg, 'dolly push-in', [], {})).toBeUndefined();
      }
    }
  });

  it('formats OpenKino internal ledger units to 1:1 display credits and USD and validates top-up packIds', () => {
    expect(platformDisplayCredits(1000)).toBe(100);
    expect(formatPlatformCredits(1000, 'en')).toBe('100');
    expect(formatPlatformUsd(1000)).toBe('$10.00');
    expect(formatPlatformCredits(8, 'en')).toBe('0.8');
    expect(formatPlatformUsd(8)).toBe('$0.08');
    expect(formatPlatformCredits(0, 'en')).toBe('0');
    expect(formatPlatformUsd(0)).toBe('$0.00');
    const parsed = platformCommandSchema.parse({
      action: 'purchase',
      operationId: '11111111-1111-4111-8111-111111111111',
      packId: 'topup-10',
    });
    expect(parsed).toEqual({
      action: 'purchase',
      operationId: '11111111-1111-4111-8111-111111111111',
      packId: 'topup-10',
    });
    expect(PLATFORM_TOPUP_PACKS).toHaveLength(6);
    for (const pack of PLATFORM_TOPUP_PACKS) {
      expect(pack.displayCredits).toBe(pack.credits / 10);
      expect(pack.amountMinor).toBe(pack.credits);
    }
  });
});
