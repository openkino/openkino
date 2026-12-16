/** Main-process-only OAuth device state. Never return the device code/token to IPC. */
export class PlatformDeviceLogin {
  private pending?: {
    code: string;
    userCode: string;
    url: string;
    expires: number;
    interval: number;
    nextPoll: number;
  };

  private revision = 0;

  constructor(
    private origin: string,
    private request: typeof fetch,
    private open: (url: string) => Promise<unknown>,
    private now = Date.now,
  ) {}

  cancel() {
    this.revision++;
    this.pending = undefined;
  }

  private receipt() {
    const p = this.pending;
    return p
      ? {
          authenticated: false,
          deviceLogin: { userCode: p.userCode, verificationUrl: p.url, expiresAt: p.expires, intervalMs: p.interval },
        }
      : { authenticated: false };
  }

  async start(openBrowser = true) {
    this.cancel();
    const revision = this.revision;
    const response = await this.request(this.origin + '/api/auth/device/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: this.origin },
      body: JSON.stringify({ client_id: 'openkino-desktop' }),
      signal: AbortSignal.timeout(30000),
    });
    const data = await response.json();
    if (revision !== this.revision) throw Error('登录已取消');
    if (
      !response.ok ||
      typeof data.device_code !== 'string' ||
      typeof data.user_code !== 'string' ||
      !Number.isFinite(data.expires_in) ||
      data.expires_in <= 0
    )
      throw Error('无法开始 Google 登录，请重试');
    const url = new URL(data.verification_uri_complete);
    if (
      url.origin !== this.origin ||
      url.pathname !== '/device' ||
      url.username ||
      url.password ||
      url.searchParams.get('user_code') !== data.user_code
    )
      throw Error('登录地址无效');
    url.search = new URLSearchParams({ user_code: data.user_code }).toString();
    url.hash = '';
    const interval = Math.max(5000, Number(data.interval || 5) * 1000);
    if (!Number.isFinite(interval) || interval > 60000) throw Error('登录响应无效');
    this.pending = {
      code: data.device_code,
      userCode: data.user_code,
      url: url.href,
      expires: this.now() + Math.min(data.expires_in, 300) * 1000,
      interval,
      nextPoll: this.now() + interval,
    };
    if (openBrowser)
      void this.open(url.href).catch(() =>
        console.warn('OpenKino could not open the system browser for Google sign-in.'),
      );
    return this.receipt();
  }

  async poll(save: (token: string) => Promise<void>) {
    const p = this.pending,
      revision = this.revision;
    if (!p) throw Error('请重新开始 Google 登录');
    if (this.now() >= p.expires) {
      this.cancel();
      throw Error('登录已过期，请重试');
    }
    if (this.now() < p.nextPoll) return this.receipt();
    p.nextPoll = this.now() + p.interval;
    const response = await this.request(this.origin + '/api/auth/device/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: this.origin },
      body: JSON.stringify({
        client_id: 'openkino-desktop',
        device_code: p.code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
      signal: AbortSignal.timeout(30000),
    });
    const data = await response.json();
    if (revision !== this.revision) throw Error('登录已取消');
    if (!response.ok) {
      if (data.error === 'authorization_pending') return this.receipt();
      if (data.error === 'slow_down') {
        p.interval += 5000;
        p.nextPoll = this.now() + p.interval;
        return this.receipt();
      }
      this.cancel();
      throw Error(data.error === 'access_denied' ? '已拒绝桌面登录，请重新授权' : '登录已失效，请重新登录');
    }
    this.pending = undefined;
    if (typeof data.access_token !== 'string' || !data.access_token) throw Error('登录响应无效');
    await save(data.access_token);
    return { authenticated: true };
  }
}
