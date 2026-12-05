// Инлайн-иконки (stroke = currentColor).
const P = {
  cursor: '<path d="M5 3l6.5 17 2.2-6.3L20 11z"/>',
  rect: '<rect x="4" y="5" width="16" height="14" rx="2"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="6.5"/>',
  star: '<path d="M12 3.5l2.6 5.5 6 .8-4.4 4.2 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.9L3.4 9.8l6-.8z"/>',
  line: '<path d="M4 19L20 5"/><circle cx="4" cy="19" r="1.6"/><circle cx="20" cy="5" r="1.6"/>',
  pen: '<path d="M4 20l3.5-1 10-10-2.5-2.5-10 10z"/><path d="M14 5l2.5 2.5"/>',
  type: '<path d="M5 6V4h14v2M12 4v16M8 20h8"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M5 17l4.5-4.5 3 3L16 12l3 3"/>',
  ruler: '<path d="M3 15L15 3l6 6L9 21z"/><path d="M7 11l2 2M10 8l2 2M13 5l2 2"/>',
  undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h9a5 5 0 015 5v1"/>',
  redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12h-9a5 5 0 00-5 5v1"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h7V3M8 21v-7h8v7"/>',
  folder: '<path d="M3 7h7l2 2h9v11H3z"/>',
  import: '<path d="M12 3v11M8 10l4 4 4-4"/><path d="M4 17v3h16v-3"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  device: '<rect x="4" y="4" width="16" height="12" rx="2"/><path d="M9 20h6M12 16v4"/><circle cx="8" cy="8" r="1"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 10.9 2M12 14v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
  eyeoff: '<path d="M3 3l18 18"/><path d="M2 12s4-6 10-6c2 0 3.8.6 5.3 1.5M22 12s-4 6-10 6c-2 0-3.8-.6-5.3-1.5"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 017-2.6"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  duplicate: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
  'align-left': '<path d="M4 4v16"/><rect x="7" y="6" width="11" height="4"/><rect x="7" y="14" width="7" height="4"/>',
  'align-center': '<path d="M12 3v18"/><rect x="5" y="6" width="14" height="4"/><rect x="8" y="14" width="8" height="4"/>',
  'align-right': '<path d="M20 4v16"/><rect x="6" y="6" width="11" height="4"/><rect x="10" y="14" width="7" height="4"/>',
  'align-top': '<path d="M4 4h16"/><rect x="6" y="7" width="4" height="11"/><rect x="14" y="7" width="4" height="7"/>',
  'align-middle': '<path d="M3 12h18"/><rect x="6" y="5" width="4" height="14"/><rect x="14" y="8" width="4" height="8"/>',
  'align-bottom': '<path d="M4 20h16"/><rect x="6" y="6" width="4" height="11"/><rect x="14" y="10" width="4" height="7"/>',
  union: '<path d="M4 9a5 5 0 015-5h2a5 5 0 015 5v2a5 5 0 01-5 5h-2a5 5 0 01-5-5z"/><path d="M9 15a5 5 0 015-5h1a5 5 0 015 5v0a5 5 0 01-5 5h-1a5 5 0 01-5-5z"/>',
  subtract: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6" stroke-dasharray="2 2"/>',
  intersect: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/><path d="M12 6.8a6 6 0 000 10.4 6 6 0 000-10.4z" fill="currentColor" opacity=".25"/>',
  array: '<rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><rect x="14" y="14" width="6" height="6"/>',
  'flip-h': '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 7L4 12l5 5zM15 7l5 5-5 5z"/>',
  'flip-v': '<path d="M3 12h18" stroke-dasharray="2 2"/><path d="M7 9l5-5 5 5zM7 15l5 5 5-5z"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  'zoom-in': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15 15l6 6M8 10.5h5M10.5 8v5"/>',
  'zoom-out': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15 15l6 6M8 10.5h5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12l4.5 4.5L19 7"/>',
  chevron: '<path d="M7 9l5 5 5-5"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  rotate: '<path d="M20 12a8 8 0 11-2.3-5.7"/><path d="M20 4v5h-5"/>',
  zap: '<path d="M13 2L4 14h6l-1 8 9-12h-6z"/>',
  home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  refresh: '<path d="M20 11a8 8 0 10-1.2 5M20 4v7h-7"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  nodes: '<path d="M5 18L10 7l7 4-3 7z"/><rect x="3" y="16" width="4" height="4" rx="1"/><rect x="8" y="5" width="4" height="4" rx="1"/><rect x="15" y="9" width="4" height="4" rx="1"/><rect x="12" y="16" width="4" height="4" rx="1"/>',
  offset: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M3 9V5a2 2 0 012-2h4M21 15v4a2 2 0 01-2 2h-4" stroke-dasharray="2 2"/>',
  split: '<path d="M12 3v6M12 15v6M3 12h6M15 12h6"/><circle cx="12" cy="12" r="3"/>',
  merge: '<circle cx="8" cy="12" r="4"/><circle cx="16" cy="12" r="4"/>',
  contrast: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 010 16z" fill="currentColor"/>',
  grid: '<path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M8 20h8"/>',
};

export function icon(name, size = 18, extra = '') {
  const body = P[name] || P.cursor;
  return `<svg class="ico ${extra}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export const LOGO = `<svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden="true">
<rect x="1.5" y="1.5" width="29" height="29" rx="9" fill="#171b23" stroke="#2b323f"/>
<path d="M8 24L22 8" stroke="#ff9d2e" stroke-width="3.4" stroke-linecap="round"/>
<path d="M8 24L22 8" stroke="#ffe0aa" stroke-width="1.2" stroke-linecap="round"/>
<circle cx="22.5" cy="7.5" r="4" stroke="#ffb45c" stroke-width="1.6"/>
<circle cx="23" cy="7" r="1.4" fill="#ffe0aa"/>
<path d="M6 26.5h7" stroke="#5ad1ff" stroke-width="2" stroke-linecap="round"/>
</svg>`;
