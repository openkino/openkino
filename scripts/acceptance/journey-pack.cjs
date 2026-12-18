const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
module.exports = async (ctx, chat, board) => {
  const { i, spec, take, acp, o, api, win, wait, primary, other, press, ids, home, open, key } = ctx;
  if (i === 0) {
    await key('Escape', 27);
    await require('./journey-busy.cjs')(ctx, chat, board);
    await board.zoom(spec.fixtures.选区.camera[2], 3, 'edgeZoom');
    await board.marquee();
    await board.zoom(1, 12, 'large');
    await board.play();
    await chat.compose('Two images ', ['A', 'B'], [0, 1]);
    await take('draft');
    acp.delay = acp.latency;
    await chat.monitor();
    await chat.send();
    await chat.delivered(2);
    await chat.finish();
    await take('posted');
    await chat.preview('first', -2);
    await chat.preview('second');
    await chat.compose('Add ', ['B']);
    await chat.send();
    await take('queued');
    await press('[data-testid=agent-queue-steer]');
    await chat.delivered(3);
    await take('steered');
    // The adapter accepts referenced steering but not inline images. Exercise
    // the intact queued fallback as the last user message for ArrowUp.
    await chat.compose('Next board ', ['A', 'B'], [0, 1]);
    await chat.send();
    await take('imageQueue');
    await press('[data-testid=agent-queue-steer]');
    await wait(320);
    await take('deferred');
    acp.delay = 0;
    await chat.stop();
    await chat.delivered(4);
    await chat.stop();
    await take('postedQueue');
    return;
  }
  if (i === 1) {
    await chat.restore();
    await take('restore');
    // Simulate external changes only to this synthetic message and project.
    const state = await api.chats().state(primary, ids[primary]);
    const msg = state.messages.findLast(m => m.role === 'user');
    const file = fs.realpathSync(msg.attachments[0].path);
    assert(
      file.startsWith(path.join(home, 'agent', 'projects', primary, 'chats', ids[primary], 'attachments') + path.sep),
    );
    fs.renameSync(file, file + '.unavailable');
    await chat.enter();
    await take('missingFile');
    const project = await api.store().update(primary, p => {
      const next = structuredClone(p),
        node = next.nodes.find(n => n.id === 'B');
      node.id = spec.fixtures.引用.replacementId;
      node.text = 'New C';
      next.revision++;
      return next;
    });
    win.webContents.send('studio:project', project);
    await wait(460);
    await chat.enter();
    await take('blocked');
    await chat.attach([5], '[data-testid=attachment-replace]');
    await take('fileFixed');
    await press('[data-testid=agent-issue] [data-testid=repair-reference]');
    await press('[data-replacement=C]');
    await take('repaired');
    await chat.enter();
    await take('review');
    await press('[data-testid=agent-back]');
    await take('cancelled');
    await chat.enter();
    await take('reviewAgain');
    await chat.confirm();
    await chat.delivered(1);
    await chat.stop();
    await take('confirmed');
  }
  await open(other);
  await take('other');
  await chat.preview('otherImage');
  await board.tab(primary);
  await take('returned');
  await chat.preview('keptImage', -2);
  await board.tab(other);
  await take('otherAgain');
  await board.tab(primary);
  await take('final');
  o.idleAt = Date.now();
};
