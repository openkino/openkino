import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({}));
import { electronCookie, parseCookieFile } from '../apps/desktop/main/agent/app-browser-cookies';

const future = Math.floor(Date.now() / 1000) + 86_400;

describe('cookie file import', () => {
  it('reads a Cookie-Editor JSON export, keeping host-only cookies host-only', () => {
    const { cookies, skipped } = parseCookieFile(
      JSON.stringify([
        {
          domain: '.example.com',
          name: 'sid',
          value: 'a',
          path: '/',
          expirationDate: future,
          httpOnly: true,
          secure: true,
          sameSite: 'no_restriction',
          hostOnly: false,
        },
        {
          domain: 'www.example.com',
          name: 'pref',
          value: 'b',
          path: '/x',
          session: true,
          hostOnly: true,
          sameSite: 'lax',
        },
        { domain: '.example.com', name: 'old', value: 'c', path: '/', expirationDate: 1000 },
        { domain: '.google.com', name: 'SID', value: 'd', path: '/', expirationDate: future },
      ]),
    );
    expect(skipped).toBe(2);
    expect(cookies).toEqual([
      {
        name: 'sid',
        value: 'a',
        domain: '.example.com',
        path: '/',
        expires: future,
        httpOnly: true,
        secure: true,
        sameSite: 'None',
      },
      {
        name: 'pref',
        value: 'b',
        domain: 'www.example.com',
        path: '/x',
        expires: -1,
        httpOnly: false,
        secure: false,
        sameSite: 'Lax',
      },
    ]);
  });

  it('reads Netscape cookies.txt with #HttpOnly_ lines', () => {
    const text = [
      '# Netscape HTTP Cookie File',
      `#HttpOnly_.example.com\tTRUE\t/\tTRUE\t${future}\tsid\tv=1`,
      `www.example.com\tFALSE\t/\tFALSE\t0\tlang\tzh`,
      '',
    ].join('\n');
    expect(parseCookieFile(text).cookies).toEqual([
      { name: 'sid', value: 'v=1', domain: '.example.com', path: '/', expires: future, httpOnly: true, secure: true },
      { name: 'lang', value: 'zh', domain: 'www.example.com', path: '/', expires: -1, httpOnly: false, secure: false },
    ]);
  });

  it('rejects a file that is neither format', () => {
    expect(() => parseCookieFile('{"hello":1}')).toThrow(/Invalid cookie file format/);
  });

  it("turns a cookie into Electron's shape: domain cookies keep the dot, host-only ones only a URL", () => {
    expect(
      electronCookie({
        name: 'sid',
        value: 'a',
        domain: '.example.com',
        path: '/',
        expires: future,
        httpOnly: true,
        secure: true,
        sameSite: 'None',
      }),
    ).toEqual({
      url: 'https://example.com/',
      name: 'sid',
      value: 'a',
      path: '/',
      domain: '.example.com',
      secure: true,
      httpOnly: true,
      expirationDate: future,
      sameSite: 'no_restriction',
    });
    expect(
      electronCookie({
        name: '__Host-x',
        value: 'a',
        domain: 'app.example.com',
        path: '/',
        expires: -1,
        httpOnly: false,
        secure: true,
      }),
    ).toEqual({
      url: 'https://app.example.com/',
      name: '__Host-x',
      value: 'a',
      path: '/',
      secure: true,
      httpOnly: false,
      sameSite: 'unspecified',
    });
  });
});
