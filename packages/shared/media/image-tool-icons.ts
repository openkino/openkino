/** Shared vector geometry for source builds and the installed Previs renderer. */
export const imageToolIcons = {
  coloredPencil: [
    ['path', { d: 'M3 5h4v12l-2 4-2-4Z', stroke: '#e6a26c', fill: '#e6a26c', fillOpacity: 0.12 }],
    ['path', { d: 'M10 2h4v15l-2 4-2-4Z', stroke: '#90bea0', fill: '#90bea0', fillOpacity: 0.12 }],
    ['path', { d: 'M17 7h4v10l-2 4-2-4Z', stroke: '#91b8df', fill: '#91b8df', fillOpacity: 0.12 }],
    ['path', { d: 'M3 16h4M10 16h4M17 16h4', stroke: 'currentColor', opacity: 0.6 }],
  ],
  minimalSketch: [
    ['path', { d: 'm13 13 6-9a1.8 1.8 0 0 1 3 2l-7 8-3 1Z' }],
    ['path', { d: 'm18 5 3 2M3 20l4-7 4 7M5 17h4M14 20h7' }],
  ],
  doodle: [
    ['path', { d: 'm14 12 5-9a1.7 1.7 0 0 1 3 2l-6 8Z' }],
    ['path', { d: 'M14 12c-3-1-4 2-4 4 3 1 6 0 6-3M3 8c-3 4 6 3 3 7s-4 6 1 6c3 0 6-3 8-1s4 1 6-1' }],
  ],
  redraw: [
    ['path', { d: 'M8 3H3v5M3 12v4M3 20h5M12 3h4', strokeDasharray: '2 2' }],
    ['path', { d: 'm11 14 7-10a2 2 0 0 1 3 3l-8 9Z' }],
    ['path', { d: 'M11 14c-4 0-1 5-6 6 5 2 9-1 8-4' }],
  ],
  relight: [
    ['circle', { cx: 12, cy: 12, r: 4 }],
    ['path', { d: 'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5' }],
  ],
  angle: [
    ['path', { d: 'm12 3 5 3v6l-5 3-5-3V6Zm0 6v6M7 6l5 3 5-3' }],
    ['path', { d: 'M4 12c-2 1-3 3-1 5 3 4 16 4 19-1M18 15l4 1-1 4' }],
  ],
  edit: [
    ['path', { d: 'M10 21H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4M2 17l5-5 4 4' }],
    ['circle', { cx: 8, cy: 8, r: 1 }],
    ['path', { d: 'm13 17 6-6 3 3-6 6-4 1Zm4-4 3 3' }],
  ],
} as const;
