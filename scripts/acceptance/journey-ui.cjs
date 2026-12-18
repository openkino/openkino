/* global q,qa,rect,center,canvasProps,projectKey */
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
module.exports = async ({ win, o, config, api, wait, save, spec, home, acp }) => {
  const { dir, root, scenario, i, ids } = config,
    { primary, other } = ids;
  const w = win.webContents,
    d = w.debugger;
  d.attach('1.3');
  const c = (method, params) => d.sendCommand(method, params);
  const run = (fn, ...args) =>
    w.executeJavaScript(typeof fn === 'string' ? fn : '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
  await c('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c('Emulation.setDeviceMetricsOverride', {
    width: spec.environment.viewportCssPx[0],
    height: spec.environment.viewportCssPx[1],
    deviceScaleFactor: spec.environment.dpr,
    mobile: false,
  });
  await wait(220);
  await run(width => {
    const q = s => document.querySelector(s),
      qa = s => [...document.querySelectorAll(s)];
    const rect = e => {
      if (typeof e === 'string') e = q(e);
      if (!e) return null;
      const { x, y, width, height } = e.getBoundingClientRect();
      return [x, y, width, height];
    };
    const center = e => {
      const [x, y, w, h] = rect(e);
      return [x + w / 2, y + h / 2];
    };
    // Read only the committed canvas props, including off-screen selected IDs.
    const canvasProps = () => {
      const e = q('.canvas');
      let f = e?.[Object.keys(e ?? {}).find(k => k.startsWith('__reactFiber$'))];
      while (f?.return) f = f.return;
      const stack = [f?.stateNode?.current];
      while (stack.length) {
        const n = stack.pop();
        if (!n) continue;
        const v = n.memoizedProps;
        if (v?.onViewport && v.selection && v.project) return v;
        stack.push(n.sibling, n.child);
      }
    };
    const projectKey = e => {
      let f = e[Object.keys(e).find(k => k.startsWith('__reactFiber$'))];
      while (f && !f.key) f = f.return;
      return f?.key;
    };
    localStorage.setItem('studio-agent-panel-width', String(width));
    Object.assign(window, { q, qa, rect, center, canvasProps, projectKey, events: [] });
    for (const type of [
      'pointerdown',
      'pointerup',
      'click',
      'compositionstart',
      'compositionupdate',
      'compositionend',
      'input',
      'wheel',
      'keydown',
    ])
      document.addEventListener(
        type,
        e =>
          window.events.push({
            time: performance.now(),
            at: Date.now(),
            type,
            trusted: e.isTrusted,
            x: e.clientX,
            y: e.clientY,
            target: e.target?.closest('[data-testid]')?.dataset.testid,
            title: e.target?.closest('button')?.title,
            key: e.key,
            data: e.data,
            inputType: e.inputType,
          }),
        true,
      );
  }, spec.environment.viewportCssPx[0] - spec.fixtures.选区.canvasCssPx[2]);
  const mouse = (type, x, y, buttons = 0) =>
    c('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      buttons,
      button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
      clickCount: type === 'mouseMoved' ? 0 : 1,
    });
  const move = (x, y, b) => mouse('mouseMoved', x, y, b),
    down = (x, y) => mouse('mousePressed', x, y, 1),
    up = (x, y) => mouse('mouseReleased', x, y);
  const press = async (s, n = 0) => {
    await run(
      (s, n) =>
        qa(s)[n]?.scrollIntoView({ block: s.includes('attachment-open') ? 'center' : 'nearest', inline: 'nearest' }),
      s,
      n,
    );
    await wait(95);
    const pt = await run(
      (s, n) => {
        const el = qa(s)[n];
        if (!el) return null;
        const [x, y] = center(el);
        return {
          s,
          x,
          y,
          disabled: el.disabled,
          hit: el.contains(document.elementFromPoint(x, y)),
          label: el.innerText?.slice(0, 80),
        };
      },
      s,
      n,
    );
    if (!pt) throw Error('Missing ' + s + ' ' + n);
    (o.clicks ??= []).push(pt);
    await move(pt.x, pt.y);
    await wait(40);
    await down(pt.x, pt.y);
    await up(pt.x, pt.y);
    await wait(180);
  };
  const key = async (key, windowsVirtualKeyCode, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp'])
      await c('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode, modifiers });
    await wait(95);
  };
  const input = '[data-testid=agent-input]';
  const shot = async tag => {
    const im = await w.capturePage(undefined, { stayHidden: true, stayAwake: true });
    fs.writeFileSync(path.join(dir, tag + '.png'), im.toPNG({ scaleFactor: im.getScaleFactors().at(-1) }));
  };
  const take = async tag => {
    const data = await run(() => {
      const cp = canvasProps(),
        e = q('[data-testid=agent-session]');
      return {
        at: Date.now(),
        pid: cp?.project.id,
        cid: e?.dataset.sessionId,
        viewport: [innerWidth, innerHeight],
        lang: document.documentElement.lang,
        canvas: rect('.canvas'),
        panel: rect('.agent-panel'),
        selection: cp?.selection,
        camera: cp?.viewport,
        transform: q('.canvas-camera')?.style.transform,
        cards: qa('.home-project-item').map(projectKey),
        tabs: qa('.shell-tab').map(projectKey),
        review: q('[data-testid=agent-review]')?.innerText,
        restored: q('.agent-restored')?.innerText,
        issues: qa('[data-testid=agent-issue]').map(e => e.innerText),
        body: document.body.innerText.slice(-1000),
        input: q('[data-testid=agent-input]')?.innerText,
        controls: qa('button[data-testid],button[data-model-id]')
          .filter(e => e.offsetWidth)
          .map(e => [e.dataset.testid ?? e.dataset.modelId, e.disabled, e.title]),
        ids: qa('[data-node-id].node').map(e => e.dataset.nodeId),
        model: q('.agent-panel .openkino-agent-model-trigger')?.innerText,
        events: window.events.splice(0),
      };
    });
    const pid = data.pid ?? api.windows().get(win)?.currentId;
    const project = api.store().get(pid);
    const chat = await api.chats().state(pid, ids[pid]);
    data.messages = chat.messages.map(m => ({
      id: m.id,
      role: m.role,
      turn: m.turnId,
      request: m.clientRequestId,
      text: m.parts
        .map(p => p.text)
        .join('')
        .slice(-130),
      refs: m.references?.map(x => x.nodeId),
      images: m.attachments?.map(a => [
        a.name,
        fs.existsSync(a.path) ? crypto.createHash('sha256').update(fs.readFileSync(a.path)).digest('hex') : null,
      ]),
    }));
    o.steps.push({
      tag,
      ...data,
      storeId: pid,
      modelId: chat.model,
      legacy: project.nodes.find(n => n.id === 'legacy'),
      edges: project.edges,
      requests: o.wire.length,
      ipc: o.ipc.length,
    });
    await shot(tag);
    save();
  };
  const open = async pid => {
    if (!(await run('q(".home-project-item")?.offsetWidth'))) await press('.shell-tab-home');
    const index = await run(id => qa('.home-project-item').findIndex(e => projectKey(e) === id), pid);
    await press('.home-project-item .home-project-card', index);
    await wait(730);
    if (await run('q(".agent-launcher")?.ariaExpanded==="false"')) await press('.agent-launcher');
    await wait(450);
    const delta = (await run('rect(".agent-panel")[2]')) - 385;
    if (delta) {
      const [x, y] = await run('center(".agent-panel-resizer")');
      await move(x, y);
      await down(x, y);
      await move(x + delta, y, 1);
      await up(x + delta, y);
      await wait(270);
    }
  };
  const ctx = {
    win,
    acp,
    c,
    run,
    wait,
    take,
    press,
    move,
    down,
    up,
    key,
    input,
    shot,
    ids,
    root,
    home,
    scenario,
    i,
    spec,
    open,
    primary,
    other,
    api,
    o,
    save,
    dir,
  };
  try {
    await take('home');
    await open(primary);
    await take('opened');
    const chat = require('./journey-chat.cjs')(ctx);
    const board = require('./journey-canvas.cjs')(ctx);
    if (scenario === 'BUSY') await require('./journey-busy.cjs')(ctx, chat, board);
    if (scenario === 'SWITCH') {
      await open(other);
      await take('other');
      await board.tab(primary);
      await board.zoom(0.14, 12, 'switchZoom');
      await chat.compose('Alpha delay ', ['A'], [0]);
      acp.delay = acp.latency;
      await chat.send();
      await board.marquee(true);
      await chat.delivered(1);
      await take('away');
      await chat.restore();
      await take('betaRestore');
      await chat.stop();
      await board.tab(primary);
      await take('returned');
    }
    if (scenario === 'PLAY') {
      await board.zoom(0.1, spec.fixtures.绘制.stepsTo10, 'small');
      await board.zoom(1, 12, 'large');
      await board.play();
    }
    if (scenario === 'SEND') {
      if (!i) {
        await chat.compose('First post ', ['A'], [0, 1]);
        await take('draft');
        await chat.send();
        await chat.delivered(1);
        await chat.stop();
        await take('sent');
      } else {
        await chat.restore();
        await take('restore');
        await chat.enter();
        await take('review');
        acp.delay = acp.latency;
        await chat.monitor();
        await chat.confirm();
        await chat.delivered(1);
        await chat.finish();
        await take('posted');
        await chat.compose('Add ', ['B']);
        await chat.send();
        await take('queued');
        await press('[data-testid=agent-queue-steer]');
        await chat.delivered(2);
        await chat.stop();
        await take('finished');
      }
    }
    if (scenario === 'LEGACY' && i) await chat.preview('history');
    if (['LEGACY', 'PACK'].includes(scenario) && !i) {
      await press('[data-node-id=legacy] .node-name');
      await take('selected');
      await press('[data-testid=text-check]');
      await take('settings');
      await press('[data-testid=text-manage]');
      await press('[data-testid=remove-media]');
      await take('removal');
      await press('[data-testid=text-save]');
      await take('removed');
      await press('[data-testid=text-check]');
      await press('[data-model-id="local/codex/text"]');
      await take('chosen');
      await press('[data-testid=text-save]');
      await take('saved');
    }
    if (scenario === 'PACK') await require('./journey-pack.cjs')(ctx, chat, board);
  } catch (error) {
    await take('failure');
    throw error;
  }
};
