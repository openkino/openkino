/* global q,qa,rect,projectKey */
const path = require('node:path'),
  fs = require('node:fs');
module.exports = ctx => {
  const { run, press, wait, take, c, input, o, acp, root, home, key } = ctx;
  const files = JSON.parse(fs.readFileSync(path.join(root, 'samples.json')));
  o.samples = files.map(x => x.hash);
  const attach = async (indices, selector = '[data-testid=agent-attachment-input]') => {
    const paths = indices.map(n => {
      const f = files[n],
        dir = path.join(home, 'pick' + n);
      fs.mkdirSync(dir, { recursive: true });
      const p = path.join(dir, f.name);
      fs.writeFileSync(p, Buffer.from(f.data, 'base64'));
      return p;
    });
    const { nodeId } = await c('DOM.querySelector', { nodeId: (await c('DOM.getDocument')).root.nodeId, selector });
    await c('DOM.setFileInputFiles', { nodeId, files: paths });
    await wait(260);
  };
  const file = '[data-testid=agent-message-attachment] [data-testid=attachment-open]';
  const preview = async (tag, n = -1, selector = file) => {
    const pos = n < 0 ? await run((s, n) => qa(s).length + n, selector, n) : n;
    await press(selector, pos);
    await wait(230);
    const data = await run(async () => {
      const el = q('[data-testid=agent-preview] img');
      if (!el) return null;
      await el.decode();
      const a = document.createElement('canvas'),
        ctx = a.getContext('2d');
      ctx.drawImage(el, 0, 0);
      return {
        width: el.naturalWidth,
        height: el.naturalHeight,
        pixel: [...ctx.getImageData(1, 1, 1, 1).data],
        rect: rect(el),
        url: el.src.split(':')[0],
      };
    });
    (o.previews ??= []).push({ tag, data });
    await take(tag);
    await key('Escape', 27);
  };
  const mention = async id => {
    await press('[data-testid=agent-mention]');
    const sel = '[data-testid=agent-mention-menu] [role=option]';
    const options = await run(s => qa(s).map(e => [projectKey(e), e.innerText]), sel);
    (o.menus ??= []).push({ id, options });
    const pos = options.findIndex(([k]) => k.startsWith(id + '-'));
    await press(sel, pos);
  };
  const compose = async (text, refs = [], images = []) => {
    await press(input);
    await c('Input.insertText', { text });
    for (const id of refs) {
      await mention(id);
      await c('Input.insertText', { text: ' ' });
    }
    if (images.length) await attach(images);
  };
  const monitor = async () =>
    run(() => {
      const frames = (window.framesObserved = []);
      const collect = () => {
        const old = q('[data-message-id=old-reply]');
        frames.push({
          at: Date.now(),
          t: performance.now(),
          cid: q('[data-testid=agent-session]')?.dataset.sessionId,
          expanded: old?.querySelector('.openkino-agent-worked-header')?.ariaExpanded,
          failed: [...(old?.querySelectorAll('.openkino-agent-activity-failed') ?? [])].filter(
            e => e.offsetWidth && e.offsetHeight,
          ).length,
          answer: old?.innerText?.includes('Legacy answer'),
          start: q('[data-testid=agent-starting]')?.dataset.requestId,
          count: qa('[data-role=user]').length,
          running: q('[data-testid=agent-panel]')?.dataset.running,
        });
        window.observeLoop = requestAnimationFrame(collect);
      };
      collect();
    });
  const finish = async () => {
    o.frames = await run(() => {
      cancelAnimationFrame(window.observeLoop);
      return window.framesObserved;
    });
  };
  const send = async () => press('[data-testid=agent-send]');
  const until = async fn => {
    for (let i = 0; i < 180; i++) {
      if (await fn()) return;
      await wait(40);
    }
    throw Error('Missing event ' + fn);
  };
  const delivered = async n => {
    await until(() => o.wire.length >= n);
    await wait(340);
  };
  const stop = async () => {
    acp.stop();
    await wait(550);
  };
  const enter = async () => {
    await run(s => q(s).focus(), input);
    await key('Enter', 13);
    await wait(300);
  };
  const restore = async () => {
    await press(input);
    await key('ArrowUp', 38);
    await wait(480);
  };
  const confirm = async () => press('[data-testid=agent-confirm]');
  return { monitor, finish, compose, attach, preview, send, delivered, until, stop, enter, restore, confirm };
};
