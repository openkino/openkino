// Rendering always uses the requested CSS viewport and DPR. Win32 can round
// the native client bounds up when converting non-client areas to DIPs.
// Use spare pixels only as margins. Never scale or stretch a smaller surface.
function viewportOverride(platform, [cw, ch], [width, height], deviceScaleFactor) {
  if (cw === width && ch === height) return null;
  if (platform !== 'win32' || !(cw >= width && ch >= height))
    throw Error('Unexpected client area: ' + [cw, ch].join('x'));
  return { width, height, deviceScaleFactor, mobile: false };
}

function assertViewport(env, [width, height], scale) {
  if (env.viewport[0] !== width || env.viewport[1] !== height || env.dpr !== scale)
    throw Error('Unexpected renderer dimensions: ' + env.viewport.join('x') + '@' + env.dpr);
}

// A renderer RAF can precede presentation. Drain the previous surface
// with an unconditional read before requesting a fresh composite. The
// read never inspects an expected color, glyph or other test result.
async function staticFrame(w, run) {
  await w.capturePage({ x: 0, y: 0, width: 1, height: 1 }, { stayHidden: true, stayAwake: true });
  w.invalidate();
  await run(
    () =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error('No animation frame for screenshot')), 2000);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            clearTimeout(timeout);
            resolve(true);
          }),
        );
      }),
  );
}

module.exports = { assertViewport, viewportOverride, staticFrame };
