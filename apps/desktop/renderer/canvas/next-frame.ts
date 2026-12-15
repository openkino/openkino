/** The next painted frame. An occluded or background window (Agent working while the user is elsewhere) fires no
 * requestAnimationFrame, but React still commits, so a short timer stands in for it there. */
export const nextFrame = () =>
  new Promise<void>(resolve => {
    if (document.hidden) setTimeout(resolve, 16);
    else requestAnimationFrame(() => resolve());
  });
