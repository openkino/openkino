/* global q,qa,rect,canvasProps */
const path = require('node:path'),
  fs = require('node:fs');
module.exports = async (ctx, chat, board) => {
  const { c, run, wait, press, take, api, primary, o, acp, win, dir, spec, input, scenario } = ctx;
  const panel = { x: 1127, y: 0, width: 385, height: 949 };
  const read = () =>
    run(() => {
      const v = q('.openkino-agent-viewport'),
        vr = v.getBoundingClientRect(),
        e = q('[data-testid=agent-input]');
      const rows = qa('[data-testid=agent-message]').filter(el => {
        const r = el.getBoundingClientRect();
        return r.bottom > vr.top && r.top < vr.bottom;
      });
      const first = rows[0],
        g = [];
      for (const el of [...rows, e]) {
        const it = document.createTreeWalker(el, NodeFilter.SHOW_TEXT),
          range = document.createRange();
        for (let n = it.nextNode(); n; n = it.nextNode())
          for (let i = 0; i < n.length; i++) {
            if (!/[\u4e00-\u9fff]/.test(n.data[i])) continue;
            range.setStart(n, i);
            range.setEnd(n, i + 1);
            const { x, y, width: w, height: h } = range.getBoundingClientRect();
            if (w < 9 || h < 10 || x < 1131 || x + w > 1505 || (el !== e && (y < vr.top + 1 || y + h > vr.bottom - 1)))
              continue;
            g.push([n.data[i], x - 1127, y, w, h, el === e]);
          }
      }
      return {
        at: Date.now(),
        t: performance.now(),
        focus: e === document.activeElement,
        text: e.innerText,
        vr: rect(v),
        top: v.scrollTop,
        bottom: v.scrollHeight - v.clientHeight - v.scrollTop,
        first: first?.dataset.messageId,
        offset: first?.getBoundingClientRect().top - vr.top,
        editor: rect(e),
        update: canvasProps().project.nodes.find(n => n.id === 'B')?.text,
        zoom: canvasProps().viewport.zoom,
        buttons: ['agent-mention', 'agent-add', 'agent-send'].map(k => rect('[data-testid=' + k + ']')),
        g,
      };
    });
  await chat.compose('Stream begin');
  await chat.send();
  await chat.delivered(1);
  const stream = setInterval(() => acp.reply?.(' 连续分镜测试'), 160);
  try {
    await board.zoom(0.1, spec.fixtures.绘制.stepsTo10, 'small');
    if (scenario === 'BUSY') await board.marquee();
    clearInterval(stream);
    await press(input);
    await c('Input.insertText', { text: '画布检查' });
    await wait(200);
    o.paint = [];
    const sample = async tag => {
      await run(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
      const data = await read();
      const image = await win.webContents.capturePage(panel, { stayHidden: true, stayAwake: true });
      const file = 'ink' + o.paint.length + '.png';
      fs.writeFileSync(path.join(dir, file), image.toPNG({ scaleFactor: 2 }));
      o.paint.push({ tag, ...data, file });
    };
    for (let n = 0; n < 12; n++) {
      const text = n < 4 ? '中文' : '中文输入';
      if (n === 0 || n === 4)
        await c('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      acp.reply(' 连续分镜测试' + n);
      const project = await api
        .store()
        .dispatch({ type: 'patch_node', id: 'B', patch: { text: 'Frame ' + n } }, primary);
      win.webContents.send('studio:project', project);
      await wait(92);
      await sample('composition');
    }
    await c('Input.insertText', { text: '中文输入' });
    await wait(125);
    await sample('committed');
    await take('composed');
    for (const type of ['keyDown', 'keyUp'])
      await c('Input.dispatchKeyEvent', {
        type,
        key: 'Enter',
        code: 'Enter',
        text: type === 'keyDown' ? '\r' : '',
        modifiers: 8,
        windowsVirtualKeyCode: 13,
      });
    await c('Input.insertText', { text: '换行测试'.repeat(12) });
    await wait(160);
    await sample('newline');
    await take('following');
    const [x, y, w, h] = o.paint.at(-1).vr;
    await board.wheel(x + w / 2, y + h / 2, 0, -450);
    await wait(350);
    await sample('up');
    await take('reader');
    for (let j = 0; j < 6; j++) {
      acp.reply(' 阅读锚点 ' + j);
      await wait(92);
      await sample('reading');
    }
    await take('reading');
  } finally {
    clearInterval(stream);
  }
  await chat.stop();
  await press(input);
  for (const [commands, key, windowsVirtualKeyCode] of [
    [['selectAll'], 'a', 65],
    [['deleteBackward'], 'Backspace', 8],
  ]) {
    await c('Input.dispatchKeyEvent', { type: 'rawKeyDown', commands, key, windowsVirtualKeyCode });
    await c('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode });
  }
  await wait(130);
  await take('cleared');
};
