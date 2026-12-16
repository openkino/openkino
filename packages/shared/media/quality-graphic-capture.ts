export type GraphicQualityMode = 'content' | 'fullFrame';
export type GraphicRoleInventory = {
  fullFrame: string[];
  content: string[];
  unmarked: number;
  unclippedStage: boolean;
};

/** Runs only inside the existing sandbox, after the normal seek. Does not
 * change layout, the viewport, template data or saved source. A padded surface
 * reveals ink beyond marked stage clips, including outlines and scale peaks. */
function prepare(mode: GraphicQualityMode, padding: number) {
  const elements = [...document.body.querySelectorAll<HTMLElement>('*')].filter(
    e => !['SCRIPT', 'STYLE', 'LINK'].includes(e.tagName),
  );
  const inventory: GraphicRoleInventory = {
    fullFrame: [],
    content: [],
    unmarked: 0,
    unclippedStage: !!document.querySelector('[data-quality-stage]'),
  };
  const snapshots = [document.documentElement, document.body, ...elements].map(
    e => [e, e.getAttribute('style')] as const,
  );
  const states = elements.map(e => {
    const marker = e.closest('[data-quality-role],[data-quality-type]');
    const role = e.closest('[data-quality-role]')?.getAttribute('data-quality-role'),
      type = marker?.getAttribute('data-quality-type');
    const decoration = !!e.closest('[data-quality-role="decoration"]');
    const fullFrame = role === 'fullFrame';
    if (
      !marker &&
      (e.childNodes.length === 0 || [...e.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
    )
      inventory.unmarked++;
    if (marker === e && !decoration) {
      const bucket = fullFrame ? inventory.fullFrame : inventory.content;
      if (!bucket.includes(role || type || 'content')) bucket.push(role || type || 'content');
    }
    return {
      e,
      show:
        !decoration && (mode === 'fullFrame' ? fullFrame : !fullFrame) && getComputedStyle(e).visibility === 'visible',
    };
  });
  // visibility, unlike display:none, preserves inline/flow geometry.
  for (const { e, show } of states) e.style.setProperty('visibility', show ? 'visible' : 'hidden', 'important');
  for (const e of [
    document.documentElement,
    document.body,
    ...document.querySelectorAll<HTMLElement>('[data-quality-stage]'),
  ])
    e.style.setProperty('overflow', 'visible', 'important');
  const bodyTransform = getComputedStyle(document.body).transform;
  document.body.style.setProperty(
    'transform',
    `translate(${padding}px,${padding}px) ${!bodyTransform || bodyTransform === 'none' ? '' : bodyTransform}`,
    'important',
  );
  (window as unknown as { __openkinoQualityRestore: () => void }).__openkinoQualityRestore = () => {
    for (const [e, style] of snapshots)
      if (style === null) e.removeAttribute('style');
      else e.setAttribute('style', style);
    delete (window as unknown as { __openkinoQualityRestore?: unknown }).__openkinoQualityRestore;
  };
  return inventory;
}

export const qualityCaptureScript = (mode: GraphicQualityMode, padding: number) =>
  `(${prepare.toString()})(${JSON.stringify(mode)},${padding})`;
export const restoreQualityCaptureScript = 'window.__openkinoQualityRestore?.()';
