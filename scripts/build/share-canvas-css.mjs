/**
 * Extract the small, self-contained stylesheet used by a shared canvas card.
 *
 * The extractor intentionally works from the checked-in renderer stylesheet and
 * keeps an explicit selector allow-list.  It has no network or provider side
 * effects; callers can pass CSS directly for deterministic tests.
 */
import postcss from 'postcss';

// Classes that can occur in a node/media card cover.  Context selectors (for
// example `.canvas-world .node`) are retained when they contain one of these
// explicitly allowed classes.
export const SHARE_CANVAS_CLASS_ALLOWLIST = Object.freeze([
  'canvas',
  'canvas-camera',
  'canvas-world',
  'edges',
  'edge-line',
  'canvas-node-placeholder',
  'node',
  'node-title',
  'node-name',
  'node-type-badge',
  'node-body',
  'node-media',
  'text-content',
  'node-media-replace',
  'node-image',
  'node-video',
  'node-error',
  'node-text',
  'node-sticky',
  'node-group',
  'node-port',
  'node-toolbar',
  'media-node-toolbar',
  'video-node-toolbar',
  'media-framed',
  'media-failed',
  'video-player',
  'video-top',
  'video-controls',
  'playback-speed',
  'video-poster-status',
  'audio-node-player',
  'audio-node-waveform',
  'audio-node-bars',
  'audio-node-playhead',
  'audio-node-time',
  'audio-node-hover',
  'audio-node-controls',
  'audio-node-toggle',
  'audio-node-error',
  'icon-button',
  'mock-label',
  'empty-media',
  'task-progress',
  'regenerating',
  'video-shot-label',
  'resize-handle',
  'playlist-card',
  'text-collapsed',
  'sticky-text',
  'text-markdown',
  'text-markdown-table',
  'text-document-link',
  'text-preview-excerpt',
  'webpage-card-content',
  'webpage-card-viewport',
  // The opened webpage or text document (see share-entry.tsx NodeView).
  'text-document-editor',
  'webpage-preview',
  'webpage-preview-actions',
  'text-document-preview',
  'text-preview-pages',
  'text-document-toolbar',
  'preview-close',
]);

const ALLOWED_CLASS = new Set(SHARE_CANVAS_CLASS_ALLOWLIST);
const CLASS_TOKEN_RE = /\.([a-zA-Z_][\w-]*)/g;
const VAR_RE = /var\(\s*(--[\w-]+)/g;
const ANIMATION_RE = /(?:animation(?:-name)?|transition(?:-property)?)\s*:\s*([^;{}]+)/i;

function selectorIsAllowed(selector) {
  CLASS_TOKEN_RE.lastIndex = 0;
  let match;
  let found = false;
  while ((match = CLASS_TOKEN_RE.exec(selector))) {
    if (ALLOWED_CLASS.has(match[1])) found = true;
  }
  return found;
}

function filterRuleSelectors(rule) {
  if (!rule.selector) return false;
  // rule.selectors splits on top-level commas only: `:is(:hover, :focus)` stays whole.
  const selectors = rule.selectors
    .map(selector => selector.trim())
    .filter(Boolean)
    .filter(selectorIsAllowed);
  if (!selectors.length) return false;
  rule.selector = selectors.join(',\n');
  return true;
}

function collectVariableReferences(node, references) {
  if (node.type === 'decl') {
    let match;
    VAR_RE.lastIndex = 0;
    while ((match = VAR_RE.exec(node.value || ''))) references.add(match[1]);
  }
  if (node.nodes) node.nodes.forEach(child => collectVariableReferences(child, references));
}

function collectAnimationReferences(node, references) {
  if (node.type === 'decl' && ANIMATION_RE.test(`${node.prop || ''}: ${node.value || ''}`)) {
    const value = node.value || '';
    // CSS animation names are the first token in animation shorthand; ignore
    // timing keywords and durations.  Keeping all identifiers is conservative.
    for (const token of value.match(/[a-zA-Z_][\w-]*/g) || []) {
      if (
        ![
          'none',
          'ease',
          'linear',
          'ease-in',
          'ease-out',
          'ease-in-out',
          'infinite',
          'forwards',
          'backwards',
          'both',
          'normal',
          'alternate',
          'reverse',
          'running',
          'paused',
        ].includes(token)
      ) {
        references.add(token);
      }
    }
  }
  if (node.nodes) node.nodes.forEach(child => collectAnimationReferences(child, references));
}

function cloneSelectedNodes(root) {
  const selected = [];
  const variableReferences = new Set();
  const animationReferences = new Set();

  const visit = node => {
    if (node.type === 'rule') {
      const clone = node.clone({ nodes: [] });
      if (filterRuleSelectors(clone)) {
        clone.nodes = node.nodes?.map(child => child.clone()) || [];
        selected.push(clone);
        collectVariableReferences(clone, variableReferences);
        collectAnimationReferences(clone, animationReferences);
      }
      return;
    }
    if (node.type === 'atrule') {
      if (node.name.toLowerCase() === 'keyframes' || node.name.toLowerCase().endsWith('keyframes')) return;
      if (node.name.toLowerCase() === 'import') return;
      if (node.nodes) {
        const wrapper = node.clone({ nodes: [] });
        for (const child of node.nodes) visitNested(child, wrapper);
        if (wrapper.nodes?.length) selected.push(wrapper);
      }
    }
  };

  const visitNested = (node, parent) => {
    if (node.type === 'rule') {
      const clone = node.clone({ nodes: [] });
      if (filterRuleSelectors(clone)) {
        clone.nodes = node.nodes?.map(child => child.clone()) || [];
        parent.append(clone);
        collectVariableReferences(clone, variableReferences);
        collectAnimationReferences(clone, animationReferences);
      }
      return;
    }
    if (node.type === 'atrule' && node.nodes) {
      const wrapper = node.clone({ nodes: [] });
      for (const child of node.nodes) visitNested(child, wrapper);
      if (wrapper.nodes?.length) parent.append(wrapper);
    }
  };

  root.nodes?.forEach(visit);
  return { selected, variableReferences, animationReferences };
}

/** Extract share-card CSS from a CSS string. */
export function extractShareCanvasCss(css, options = {}) {
  if (typeof css !== 'string') throw new TypeError('extractShareCanvasCss expects a CSS string');
  const source = postcss.parse(css, { from: options.from || 'src/styles.css' });
  const { selected, variableReferences, animationReferences } = cloneSelectedNodes(source);
  const output = postcss.root();

  // Keep the renderer's theme variables (the design tokens and each stylesheet's own :root).  They are tiny and
  // avoid silently changing the card when a variable is introduced by a later stylesheet edit.
  for (const node of source.nodes ?? [])
    if (node.type === 'rule' && node.selector?.trim() === ':root') output.append(node.clone());

  selected.forEach(node => output.append(node));

  // Include only keyframes referenced by retained declarations.  This avoids
  // dragging unrelated editor animations into the share payload.
  source.walkAtRules(atRule => {
    if (!atRule.name.toLowerCase().endsWith('keyframes')) return;
    const name = (atRule.params || '').trim().split(/\s+/)[0];
    if (name && animationReferences.has(name)) output.append(atRule.clone());
  });

  // Resolve custom-property references transitively by retaining declarations
  // from :root.  (The complete :root rule above is intentionally retained, so
  // this set also documents which variables the extracted rules consume.)
  void variableReferences;
  return output.toString();
}
