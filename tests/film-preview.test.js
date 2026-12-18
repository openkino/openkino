// @vitest-environment happy-dom
import { act, createElement, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FilmHost } from '../apps/desktop/main/editor/film-host';
import { App } from '@/App';
import { api } from '@/api';
import { Preview } from '@/editor/Preview';
import { useFilm } from '@/editor/use-film';
import { applyStudioHost } from '@/lib/host';

vi.mock('@/api', () => ({
  api: { projects: vi.fn(async () => [{ id: 'recent' }]), film: vi.fn(), edit: vi.fn() },
  listen: () => () => {},
  projectEvents: () => () => {},
  studioConnection: { get: () => 'up', subscribe: () => () => {} },
}));
vi.mock('@/components/ProjectPage', () => ({ ProjectPage: ({ projectId }) => projectId }));
vi.mock('@/components/Launcher', () => ({ Launcher: () => null }));
vi.mock('@/components/ProjectsLibrary', () => ({ ProjectsPopover: () => null }));
vi.mock('@/components/HostAgentCursors', () => ({ HostAgentCursors: () => null }));
vi.mock('@/components/WhatsNew', () => ({ WhatsNew: () => null }));
vi.mock('@/components/canvas/load', () => ({ loadCanvas: async () => {} }));
vi.mock('@/lib/project-sources', () => ({ sourcesApi: { preload: () => {} } }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const origin = 'https://film.invalid';
const stage = { w: 1280, h: 720 };
const initial = { rev: 'one', value: { stage, tracks: [{ clips: [{ id: 'v1', src: 'a.mp4', time: [0, 58 / 30] }] }] } };
const clock = { time: 0 };
const info = vi.fn();
let root, host, film;

// Use the actual managed revision protocol. ProjectView publishes the timeline alone
// if the very first picture fails, which clears the candidate passed to Preview.
function Editor({ id }) {
  const [error, setError] = useState(null);
  film = useFilm(
    id,
    initial,
    () => {},
    () => {},
    { presentOnDraw: true },
  );
  const { candidate, present, refresh, rev } = film;
  const revision = useMemo(
    () => candidate && { rev: candidate.rev, present: () => present(candidate) },
    [candidate, present],
  );
  useEffect(() => {
    if (error && candidate && !rev) present(candidate);
  }, [error, candidate, rev, present]);
  if (!candidate && !rev) return null;
  return createElement(Preview, {
    folder: origin + '/' + id + '/',
    stage,
    managed: true,
    revision,
    onRevisionNeeded: refresh,
    onRetry: film.retryPreview,
    time: () => clock.time,
    onInfo: info,
    onError: setError,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  api.film.mockResolvedValue({ ...initial, doc: {}, text: '' });
  clock.time = 0;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'get').mockReturnValue('about:blank');
  // No real network or decoder. Each iframe has its own message source, just as in Chromium.
  const windows = new WeakMap();
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockImplementation(function () {
    if (!windows.has(this)) windows.set(this, { postMessage: vi.fn() });
    return windows.get(this);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  applyStudioHost();
  vi.useRealTimers();
  history.replaceState(null, '', '/');
});

const open = (id = 'a') => act(() => root.render(createElement(Editor, { id, key: id })));
const loading = () => host.querySelector('iframe[data-loading]')?.contentWindow;
const shown = () => host.querySelector('iframe:not([data-loading])')?.contentWindow;
const advance = ms => act(() => vi.advanceTimersByTime(ms));
const message = (source, type, data = {}) =>
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { source, origin, data: { source: 'openfilm-film', type, ...data } }),
    );
  });

function ready(source) {
  message(source, 'ready', { duration: 58 / 30, width: 1280, height: 720, sounds: [], spans: [] });
  return source.postMessage.mock.calls.map(([m]) => m).find(m => m.type === 'seek');
}

function draw(source) {
  const seek = ready(source);
  expect(seek).toMatchObject({ publish: true, t: clock.time });
  message(source, 'seeked', { seq: seek.seq, t: seek.t, drawn: true });
  expect(shown()).toBe(source);
  expect(info).toHaveBeenCalledWith(expect.objectContaining({ duration: 58 / 30 }));
}

it('warms only the Studio shell, but still opens the recent project at the ordinary root', async () => {
  const studio = new FilmHost({});
  vi.spyOn(studio, 'ensure').mockResolvedValue({ origin: location.origin, key: 'test' });
  const target = new URL(await studio.warmUrl()).searchParams.get('to');
  history.replaceState(null, '', target);
  await act(async () => root.render(createElement(App)));
  advance(60_000);
  expect(api.projects).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('recent');
  await act(async () => {
    history.replaceState(null, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(host.textContent).toBe('recent');
});

it.each(['no ready', 'no seeked', 'error', 'terminal seek'])(
  'keeps an actionable initial failure (%s) and retries in place at frame 38',
  async fault => {
    open();
    const old = loading();
    const seek = fault !== 'no ready' && ready(old);
    if (fault === 'error') message(old, 'error', { message: 'decoder failed' });
    if (fault === 'terminal seek') message(old, 'seeked', { seq: seek.seq, drawn: false, terminal: true });
    if (fault.startsWith('no ')) advance(30_000);
    advance(2000);
    expect(film.rev).toBe('one');
    expect(host.querySelector('[role=alert] button')?.textContent).toBe('Retry preview');
    expect(host.querySelector('[role=status]')).toBeNull();
    expect(info).not.toHaveBeenCalled();
    advance(120_000);
    expect(loading()).toBeUndefined();
    expect(api.film).not.toHaveBeenCalled();
    clock.time = 38 / 30;
    await act(async () => host.querySelector('button').click());
    const retry = loading();
    expect(retry).not.toBe(old);
    message(old, 'seeked', { t: 0, seq: 1, drawn: true });
    expect(shown()).toBeUndefined();
    draw(retry);
    expect(api.film).not.toHaveBeenCalled();
    advance(60_000);
    expect(shown()).toBe(retry);
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(api.edit).not.toHaveBeenCalled();
  },
);

it('starts only after the native view is revealed, even when document visibility never changes', () => {
  const listeners = new Set();
  vi.stubGlobal('openfilmHost', {
    onPreviewVisibility(listener) {
      listeners.add(listener);
      listener(false);
      return () => listeners.delete(listener);
    },
  });
  applyStudioHost();
  const visible = value => act(() => listeners.forEach(listener => listener(value)));
  open();
  advance(60_000);
  expect(loading()).toBeUndefined();
  visible(true);
  const old = loading();
  ready(old);
  visible(false);
  advance(60_000);
  expect(loading()).toBeUndefined();
  expect(host.querySelector('[role=alert]')).toBeNull();
  clock.time = 38 / 30;
  visible(true);
  const fresh = loading();
  expect(fresh).not.toBe(old);
  visible(true);
  expect(loading()).toBe(fresh);
  message(old, 'seeked', { seq: 1, drawn: true });
  expect(shown()).toBeUndefined();
  draw(fresh);
  expect(api.film).not.toHaveBeenCalled();
  act(() => root.render(null));
  expect(listeners.size).toBe(0);
});

it('sends one initial seek, ignores mismatched replies and stops clock pings on failure', () => {
  open();
  const source = loading();
  const seek = ready(source);
  ready(source);
  expect(source.postMessage.mock.calls.filter(([m]) => m.type === 'seek')).toHaveLength(1);
  message(source, 'seeked', { seq: seek.seq + 1, t: 0, drawn: true });
  expect(shown()).toBeUndefined();
  message(source, 'error', { message: 'failed' });
  source.postMessage.mockClear();
  advance(32_000);
  expect(source.postMessage).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert] button')).toBeTruthy();
});

it('bounds repeated stale revisions to one read and allows a fresh manual attempt', async () => {
  open();
  const old = loading();
  message(old, 'revision-stale');
  message(old, 'revision-stale');
  await act(async () => {});
  const next = loading();
  expect(next).not.toBe(old);
  message(next, 'revision-stale');
  advance(2000);
  expect(host.querySelector('[role=alert] button')).toBeTruthy();
  advance(90_000);
  expect(api.film).toHaveBeenCalledTimes(1);
  await act(async () => host.querySelector('button').click());
  draw(loading());
});

it('cancels a hidden attempt and resumes once, keeping a completed picture on subsequent hides', () => {
  let visible = true;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (visible ? 'visible' : 'hidden'));
  const visibility = value =>
    act(() => {
      visible = value;
      document.dispatchEvent(new Event('visibilitychange'));
    });
  open();
  const old = loading();
  ready(old);
  visibility(false);
  advance(60_000);
  expect(loading()).toBeUndefined();
  visibility(true);
  const next = loading();
  expect(next).not.toBe(old);
  message(old, 'error', { message: 'late' });
  draw(next);
  clock.time = 38 / 30;
  visibility(false);
  visibility(true);
  expect(shown()).toBe(next);
  expect(loading()).toBeUndefined();
});

it('retains the good picture and undo history while a replacement fails and is retried', async () => {
  open();
  const first = loading();
  draw(first);
  clock.time = 38 / 30;
  const saved = { ...initial, rev: 'two', value: { ...initial.value, stage: { w: 960, h: 540 } }, doc: {}, text: '' };
  api.edit.mockResolvedValue(saved);
  api.film.mockResolvedValue(saved);
  await act(async () => {
    await film.edit([{ op: 'stage', w: 960, h: 540 }]);
  });
  expect(film.canUndo).toBe(true);
  await act(async () => film.refresh());
  const old = loading();
  ready(old);
  message(old, 'error', { message: 'refresh failed' });
  advance(3000);
  expect(shown()).toBe(first);
  expect(host.querySelector('button')?.textContent).toBe('Retry preview');
  await act(async () => host.querySelector('button').click());
  draw(loading());
  expect(film.film.stage).toEqual(saved.value.stage);
  expect(film.canUndo).toBe(true);
  expect(api.edit).toHaveBeenCalledTimes(1);
  api.edit.mockResolvedValue({ ...initial, rev: 'three' });
  await act(async () => film.undo());
  expect(film.film.stage).toEqual(stage);
  expect(film.canRedo).toBe(true);
});

it('waits for a pending edit before retrying and never publishes the old revision', async () => {
  open();
  message(loading(), 'error', { message: 'failed' });
  advance(2000);
  const edited = { ...initial, rev: 'two', value: { ...initial.value, stage: { w: 960, h: 540 } }, doc: {}, text: '' };
  let save;
  api.edit.mockReturnValueOnce(
    new Promise(resolve => {
      save = resolve;
    }),
  );
  api.film.mockResolvedValue(edited);
  await act(async () => {
    void film.edit([{ op: 'stage', w: 960, h: 540 }]);
    host.querySelector('[role=alert] button').click();
  });
  expect(loading()).toBeUndefined();
  expect(api.film).not.toHaveBeenCalled();
  await act(async () => {
    save(edited);
    await film.settled();
  });
  expect(api.film).toHaveBeenCalledTimes(1);
  expect(film.candidate.rev).toBe('two');
  draw(loading());
  expect(film.rev).toBe('two');
  expect(film.canUndo).toBe(true);
  expect(api.edit).toHaveBeenCalledTimes(1);
});

it('drops delayed messages and deadlines from A → B → A', () => {
  open();
  const a = loading();
  ready(a);
  open('b');
  const b = loading();
  ready(b);
  open();
  const latest = loading();
  message(a, 'seeked', { seq: 1, t: 0, drawn: true });
  message(b, 'error', { message: 'late B' });
  expect(shown()).toBeUndefined();
  draw(latest);
  advance(60_000);
  expect(shown()).toBe(latest);
  expect(info).toHaveBeenCalledTimes(1);
});
