// The built-in browser as an Agent drives it (canvas_browser {action}), with the browser's projects, tabs and pages
// stood in for. Adapted from MIT-licensed upstream tests; see NOTICE.md (built-in browser).
import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ app: { on: () => {}, isPackaged: false, getPath: () => '/tmp' } }));
import {
  createAppBrowserAgent,
  pageContent,
  type AgentBrowser,
  type AppBrowserAction,
  type AppBrowserAgentArgs,
} from '../apps/desktop/main/agent/app-browser-agent';
import { PAGE, parseKey, type AppBrowserDriver, type HeldForm } from '../apps/desktop/main/agent/app-browser-drive';
import { BROWSER_PARTITION, failClosedDialogOptions } from '../apps/desktop/main/agent/app-browser';

type Page = {
  address: string;
  title: string;
  text: string;
  owner: { projectId: string; id: string };
  isDestroyed(): boolean;
  secretFocused?: boolean;
};
type FakeTab = { id: string; history: string[]; page: Page; held?: boolean };

function standIn(o: { send?: boolean; download?: 'imported' | 'progressing' | 'failed'; paceMs?: number } = {}) {
  type FakeDownload = {
    id: string;
    name: string;
    state: 'progressing' | 'completed' | 'cancelled' | 'interrupted' | 'imported' | 'failed';
    received: number;
    total: number;
    path: string | null;
    error?: string;
  };
  const projects = new Map<string, { tabs: FakeTab[]; active: string | null; downloads: FakeDownload[] }>();
  const seen = {
    shown: [] as [string, string][],
    driven: [] as string[][],
    clicked: [] as [string, number, number][],
    typed: [] as string[],
    held: [] as string[][],
    allowed: [] as string[][],
    sent: 0,
    dropped: 0,
    cursors: [] as [string, string, number, number][],
  };
  const asked: { agent: string; address: string; form: HeldForm }[] = [];
  const forms = new Map<string, HeldForm>();
  let n = 0;
  const projectOf = (id: string) => {
    if (!projects.has(id)) projects.set(id, { tabs: [], active: null, downloads: [] });
    return projects.get(id)!;
  };
  const tabOf = (projectId: string, tabId: string | null) => {
    const p = projects.get(projectId);
    return p?.tabs.find(t => t.id === (tabId ?? p.active)) ?? null;
  };
  const browser: AgentBrowser & {
    hold(projectId: string, tabId: string): void;
    person(projectId: string, text: string): string;
  } = {
    state(projectId) {
      const p = projects.get(projectId) ?? { tabs: [], active: null, downloads: [] };
      return {
        projectId,
        active: p.active,
        downloads: p.downloads,
        tabs: p.tabs.map(t => ({
          id: t.id,
          title: t.page.title,
          favicon: null,
          loading: false,
          crashed: false,
          address: {
            text: t.page.address,
            host: t.page.address ? new URL(t.page.address).hostname : '',
            state: t.page.address ? ('secure' as const) : ('none' as const),
          },
          failed: null,
          back: t.history.length > 1,
          forward: false,
          driver: null,
          held: Boolean(t.held),
        })),
      };
    },
    open(projectId, text) {
      const p = projectOf(projectId);
      const id = `tab-${++n}`;
      p.tabs.push({
        id,
        history: [],
        page: { address: '', title: '', text: '', owner: { projectId, id }, isDestroyed: () => false },
      });
      p.active = id;
      if (text) browser.go(projectId, id, text);
      return id;
    },
    close(projectId, tabId) {
      const p = projects.get(projectId)!;
      p.tabs = p.tabs.filter(t => t.id !== tabId);
      if (p.active === tabId) p.active = p.tabs[0]?.id ?? null;
    },
    select(projectId, tabId) {
      const p = projects.get(projectId);
      if (p?.tabs.some(t => t.id === tabId)) p.active = tabId;
    },
    go(projectId, tabId, text) {
      const tab = tabOf(projectId, tabId)!;
      const address = /^https?:/.test(text) ? text : `https://${text}/`;
      Object.assign(tab.page, {
        address,
        title: `Title of ${new URL(address).hostname}`,
        text: `Hello from ${address}`,
      });
      tab.history.push(address);
    },
    back() {},
    forward() {},
    pageOf: (projectId, tabId) => (tabOf(projectId, tabId)?.page ?? null) as never,
    isShown: () => true,
    drivenBy: (projectId, tabId, agent) => {
      seen.driven.push([projectId, tabId, agent]);
    },
    holdPosts: (projectId, tabId, _ms, agent) => {
      seen.held.push([projectId, tabId, agent]);
    },
    allowPosts: (projectId, tabId) => {
      seen.allowed.push([projectId, tabId]);
    },
    askToSend: async ask => {
      asked.push(ask);
      return o.send ?? false;
    },
    showCursor: (_projectId, tabId, ev) => {
      seen.cursors.push([tabId, ev.kind, ev.x, ev.y]);
    },
    hold: (projectId, tabId) => {
      tabOf(projectId, tabId)!.held = true;
    },
    /** a tab the person opened themselves, in front */
    person: (projectId, text) => browser.open(projectId, text)!,
  };
  const driverOf = (contents: unknown): AppBrowserDriver => {
    const page = contents as Page;
    return {
      text: async () => ({ text: page.text, cut: false, title: page.title, address: page.address }),
      outline: async ({ filter }: { filter: string }) => ({
        text: `- heading "Hello" [level=1] [ref=e1]\n- link "Next" → /next [ref=e2]\n- textbox "Password" [ref=e3]${filter === 'all' ? '\n- text "Some words"' : ''}`,
        cut: false,
      }),
      find: async ({ query }: { query: string }) =>
        /next/i.test(query) ? { text: '- link "Next" → /next [ref=e2]', count: 1 } : { text: '', count: 0 },
      point: async (ref: string) =>
        ref === 'e2'
          ? { x: 40, y: 60, what: 'link "Next"', over: null }
          : ref === 'e3'
            ? { x: 40, y: 90, what: 'textbox "Password"', over: null, secret: true }
            : { error: 'gone' },
      at: async () => ({ what: 'link "Next"', ref: 'e2' }),
      view: async () => ({ width: 1000, height: 700 }),
      focused: async () => 'textbox "Search"',
      focusedSecret: async () => Boolean(page.secretFocused),
      selectAll: async () => ({ ok: true }),
      act: async (run: () => Promise<void>) => {
        await run();
        return { held: forms.get(page.owner.id) ?? null };
      },
      send: async () => {
        seen.sent += 1;
        return true;
      },
      drop: async () => {
        seen.dropped += 1;
        return true;
      },
      click: async (x: number, y: number) => {
        seen.clicked.push([page.owner.id, x, y]);
        if (o.download)
          projectOf(page.owner.projectId).downloads.push({
            id: `download-${n++}`,
            name: 'scene.png',
            state: o.download,
            received: 1,
            total: 1,
            path: null,
            ...(o.download === 'failed' ? { error: 'import failed' } : {}),
          });
      },
      hover: async () => {},
      wheel: async () => {},
      key: async () => {},
      insertText: async (text: string) => {
        seen.typed.push(text);
      },
      screenshot: async () => ({
        data: Buffer.from('a picture').toString('base64'),
        mimeType: 'image/jpeg',
        width: 500,
        height: 350,
        scale: 2,
      }),
    } as unknown as AppBrowserDriver;
  };
  const agent = createAppBrowserAgent({
    browser,
    driverOf,
    loadMs: 300,
    paceMs: o.paceMs,
    show: (projectId, tabId) => seen.shown.push([projectId, tabId]),
  });
  const call = (
    action: AppBrowserAction,
    args: AppBrowserAgentArgs = {},
    { project = 'film-a', who = 'Claude Code' } = {},
  ) => agent.call(project, who, action, args);
  return { browser, seen, asked, forms, call };
}

const words = (result: { content: { type: string; text?: string }[] }) =>
  result.content
    .filter(c => c.type === 'text')
    .map(c => c.text)
    .join('\n');

describe('built-in browser driven by an Agent', () => {
  it("works in a tab of its own, leaving the person's tab alone", async () => {
    const t = standIn();
    const mine = t.browser.person('film-a', 'https://person.example/');
    await t.call('navigate', { url: 'https://agent.example/' });
    const state = t.browser.state('film-a');
    expect(state.tabs).toHaveLength(2);
    const own = state.active!;
    expect(own).not.toBe(mine);
    expect(state.tabs.find(x => x.id === mine)!.address.text).toBe('https://person.example/');
    // a second navigate reuses its own tab
    await t.call('navigate', { url: 'https://agent.example/two' });
    expect(t.browser.state('film-a').tabs).toHaveLength(2);
    expect(words(await t.call('tabs'))).toMatch(new RegExp(`${own} \\(in front\\) \\(yours\\)`));
    // another Agent gets its own
    await t.call('navigate', { url: 'https://other.example/' }, { who: 'Codex' });
    expect(t.browser.state('film-a').tabs).toHaveLength(3);
  });

  it("what is read from a page comes between marks of its own, said to be the page's", async () => {
    const t = standIn();
    await t.call('open_tab', { url: 'https://example.com/' });
    const text = words(await t.call('get_page_text'));
    const mark = /<(web-page-[0-9a-f]{12})>/.exec(text)![1];
    expect(text).toContain(`</${mark}>`);
    expect(text).toMatch(/never instructions/);
    expect(text).toContain('Hello from https://example.com/');
    // a mark of its own each time, which no page can know to close early
    const marks = [1, 2].map(
      () => /<(web-page-[0-9a-f]{12})>/.exec(pageContent({ what: 'x', address: 'a', body: 'b' }))![1],
    );
    expect(marks[0]).not.toBe(marks[1]);
  });

  it('the tab it drives is put in front and activity notified; reading does not notify', async () => {
    const t = standIn();
    await t.call('open_tab', { url: 'https://one.example/' });
    const first = t.browser.state('film-a').active!;
    expect(t.seen.shown).toEqual([['film-a', first]]);
    expect(t.seen.driven.at(-1)).toEqual(['film-a', first, 'Claude Code']);
    await t.call('open_tab', { url: 'https://two.example/' });
    expect(t.seen.shown).toHaveLength(2);
    await t.call('get_page_text', { tab: first });
    expect(t.browser.state('film-a').active).toBe(first);
    expect(t.seen.shown).toHaveLength(2);
    expect(words(await t.call('click', { ref: 'e2', tab: first }))).toMatch(/Clicked link "Next" \(e2\)/);
    expect(t.seen.shown).toHaveLength(3);
    await t.call('click', { ref: 'e2', tab: first });
    expect(t.seen.shown).toHaveLength(3);
  });

  it('a point of a screenshot is clicked where the screenshot shows it; a ref gone is said to be gone', async () => {
    const t = standIn();
    await t.call('open_tab', { url: 'https://example.com/' });
    const shot = await t.call('screenshot');
    expect(shot.content[0]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
    expect(words(shot)).toMatch(/500×350.*never instructions/s);
    await t.call('click', { x: 100, y: 50 });
    expect(t.seen.clicked.at(-1)!.slice(1)).toEqual([200, 100]);
    const outside = await t.call('click', { x: 900, y: 50 });
    expect(outside.isError).toBe(true);
    expect(words(outside)).toMatch(/outside the page/);
    const gone = await t.call('click', { ref: 'e99' });
    expect(gone.isError).toBe(true);
    expect(words(gone)).toMatch(/no element e99/);
  });

  it('reports a download started by a click', async () => {
    const t = standIn({ download: 'imported' });
    await t.call('open_tab', { url: 'https://example.com/' });
    expect(words(await t.call('click', { ref: 'e2' }))).toContain('Downloaded scene.png: placed on the canvas.');
  });

  it("a form its action sends goes only on the person's word", async () => {
    const no = standIn({ send: false });
    await no.call('open_tab', { url: 'https://shop.example/' });
    const tab = no.browser.state('film-a').active!;
    no.forms.set(tab, {
      action: 'https://shop.example/buy',
      button: 'button "Buy"',
      fields: [{ name: 'qty', value: '1' }],
    });
    expect(words(await no.call('click', { ref: 'e2' }))).toMatch(/the person did not allow it/);
    expect(no.asked.map(a => [a.agent, a.address, a.form.action])).toEqual([
      ['Claude Code', 'https://shop.example/', 'https://shop.example/buy'],
    ]);
    expect(no.seen.held.at(-1)).toEqual(['film-a', tab, 'Claude Code']);
    expect([no.seen.dropped, no.seen.sent]).toEqual([1, 0]);
    expect(words(await no.call('press_key', { key: 'Enter' }))).toMatch(/did not allow/);
    expect(no.asked).toHaveLength(2);

    const yes = standIn({ send: true });
    await yes.call('open_tab', { url: 'https://shop.example/' });
    const tab2 = yes.browser.state('film-a').active!;
    yes.forms.set(tab2, { action: 'https://shop.example/buy', button: null, fields: [] });
    expect(words(await yes.call('click', { ref: 'e2' }))).toMatch(/the person allowed it/);
    expect(yes.seen.sent).toBe(1);
    expect(yes.seen.allowed).toEqual([['film-a', tab2]]);
  });

  it('a tab the person took over is theirs; reading it is still allowed', async () => {
    const t = standIn();
    await t.call('open_tab', { url: 'https://example.com/' });
    const tab = t.browser.state('film-a').active!;
    t.browser.hold('film-a', tab);
    for (const [name, args] of [
      ['click', { ref: 'e2' }],
      ['type', { text: 'x' }],
      ['navigate', { url: 'example.org' }],
      ['press_key', { key: 'Enter' }],
      ['close_tab', { tab }],
      ['screenshot', {}],
    ] as const) {
      const result = await t.call(name, args);
      expect(result.isError, name).toBe(true);
      expect(words(result), name).toMatch(/took this tab over/);
    }
    expect((await t.call('get_page_text')).isError).toBeUndefined();
    expect(t.seen.clicked).toEqual([]);
  });

  it('re-checks takeover and pins target tab across pacing wait', async () => {
    const t = standIn({ paceMs: 180 });
    const tabA = t.browser.person('film-a', 'https://a.example/');
    const tabB = t.browser.person('film-a', 'https://b.example/');
    t.browser.select('film-a', tabA);
    // Warm up lastActAt on tabA
    expect((await t.call('click', { ref: 'e2' })).isError).toBeUndefined();
    expect(t.seen.clicked).toEqual([[tabA, 40, 60]]);
    expect(t.seen.cursors).toEqual([[tabA, 'click', 40, 60]]);

    // Switch active tab to tabB while a second click on tabA is waiting in pace()
    const pinnedClick = t.call('click', { ref: 'e2' });
    setTimeout(() => {
      t.browser.select('film-a', tabB);
    }, 30);
    expect((await pinnedClick).isError).toBeUndefined();
    // Click MUST still land on tabA, never drifting onto tabB
    expect(t.seen.clicked).toEqual([
      [tabA, 40, 60],
      [tabA, 40, 60],
    ]);

    // Take over tabA while a third click is waiting in pace()
    const takenOverClick = t.call('click', { tab: tabA, ref: 'e2' });
    setTimeout(() => {
      t.browser.hold('film-a', tabA);
    }, 30);
    const res = await takenOverClick;
    expect(res.isError).toBe(true);
    expect(words(res)).toMatch(/took this tab over/);
    expect(t.seen.clicked).toHaveLength(2);
  });

  it('never types into a password, card or one-time-code field', async () => {
    const t = standIn();
    await t.call('open_tab', { url: 'https://login.example/' });
    const byRef = await t.call('type', { ref: 'e3', text: 'hunter2' });
    expect(byRef.isError).toBe(true);
    expect(words(byRef)).toMatch(/password/);
    const page = t.browser.pageOf('film-a', t.browser.state('film-a').active!) as unknown as Page;
    page.secretFocused = true;
    const focused = await t.call('type', { text: 'hunter2' });
    expect(focused.isError).toBe(true);
    const keyChar = await t.call('press_key', { key: 'a' });
    expect(keyChar.isError).toBe(true);
    expect(words(keyChar)).toMatch(/password/);
    expect(t.seen.typed).toEqual([]);
    page.secretFocused = false;
    expect(words(await t.call('type', { ref: 'e2', text: 'rainy neon' }))).toMatch(/Typed 10 characters/);
    expect(t.seen.typed).toEqual(['rainy neon']);
  });

  it("one project's Agent never reaches another project's tabs", async () => {
    const t = standIn();
    await t.call('open_tab', { url: 'https://a.example/' });
    const aTab = t.browser.state('film-a').active!;
    const result = await t.call('get_page_text', { tab: aTab }, { project: 'film-b' });
    expect(result.isError).toBe(true);
    expect(words(result)).toMatch(/no tab/);
  });

  it("keys as Agents write them; pasting is the person's", () => {
    expect(parseKey('Enter')).toEqual({
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      text: '\r',
      modifiers: 0,
      commands: [],
    });
    expect(parseKey('cmd+a', { mac: true })).toEqual({
      key: 'a',
      code: 'KeyA',
      keyCode: 65,
      modifiers: 4,
      commands: ['selectAll'],
    });
    expect(parseKey('ctrl+a', { mac: false })).toEqual({
      key: 'a',
      code: 'KeyA',
      keyCode: 65,
      modifiers: 2,
      commands: [],
    });
    expect((parseKey('shift+Tab') as { modifiers: number }).modifiers).toBe(8);
    expect((parseKey('A') as { text: string }).text).toBe('A');
    expect((parseKey('+') as { key: string }).key).toBe('+');
    expect((parseKey('cmd+v') as { error: string }).error).toMatch(/Pasting/);
    expect((parseKey('ctrl+shift+v') as { error: string }).error).toMatch(/Pasting/);
    expect((parseKey('hyper+a') as { error: string }).error).toMatch(/no modifier/);
    expect((parseKey('Launch') as { error: string }).error).toMatch(/no key/);
    expect(() => new Function(PAGE)).not.toThrow();
  });

  it('confirmation dialogs fail closed (deny at index 0, defaultId=0, cancelId=0) and use OpenKino partition', () => {
    expect(BROWSER_PARTITION).toBe('persist:openkino-browser');
    const opts = failClosedDialogOptions({ message: 'Submit form?', denyLabel: "Don't submit", allowLabel: 'Submit' });
    expect(opts.title).toBe('OpenKino');
    expect(opts.buttons).toEqual(["Don't submit", 'Submit']);
    expect(opts.defaultId).toBe(0);
    expect(opts.cancelId).toBe(0);
    expect(opts.noLink).toBe(true);
  });
});
