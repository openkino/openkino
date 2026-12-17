import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { attachWebSession, encodeWire } from '../apps/desktop/main/canvas/canvas-web-session';
import { mirrorInvoke } from '../apps/desktop/main/app/ipc-mirror';

vi.mock('../apps/desktop/main/app/ipc-mirror', () => ({ mirrorInvoke: vi.fn(), mirrorSend: vi.fn() }));

it.each([
  'studio:browserAccounts:list',
  'studio:browserAccounts:importBatch',
  'studio:appBrowser',
  'studio:activity:list',
  'studio:activity:act',
])('keeps %s and browser state off the web session', async channel => {
  const socket = Object.assign(new EventEmitter(), { OPEN: 1, readyState: 1, close: vi.fn(), send: vi.fn() });
  const shadow = Object.assign(new EventEmitter(), { webContents: { send: vi.fn() } });
  await attachWebSession(socket as never, shadow as never, () => true);
  shadow.webContents.send('studio:app-browser', { tabs: [] });
  shadow.webContents.send('studio:browser-accounts-changed');
  shadow.webContents.send('studio:activity', { eventId: 'test' });
  expect(socket.send).not.toHaveBeenCalled();
  socket.emit('message', encodeWire({ t: 'invoke', id: 1, channel, args: [] }), false);
  expect(socket.close).toHaveBeenCalledWith(1008, 'Invalid invocation');
  expect(mirrorInvoke).not.toHaveBeenCalled();
});
