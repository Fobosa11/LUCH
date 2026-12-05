// Модель проекта, сохранение/загрузка, экспорт SVG.
import { IDENTITY } from './matrix.js';
import { bboxOfSubs, transformSubs, subsToSvgPath } from './geometry.js';

export const APP_ID = 'luch-studio';
export const PROJECT_VERSION = 1;
export const FILE_EXTENSION = 'luch';

let idCounter = 0;
export function uid(prefix = 'id') {
  idCounter = (idCounter + 1) % 100000;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export const LAYER_COLORS = ['#FF4D4D', '#4DA3FF', '#FFD24D', '#54D98C', '#C77DFF', '#FF8A3D', '#5AD1FF', '#FF6FAE'];

export function defaultLayers() {
  return [
    {
      id: 'layer_cut',
      name: 'Резка',
      color: '#FF4D4D',
      mode: 'line',
      speed: 300,
      power: 100,
      passes: 2,
      interval: 0.1,
      angle: 0,
      outline: false,
      visible: true,
      output: true,
      note: '',
    },
    {
      id: 'layer_engrave',
      name: 'Гравировка',
      color: '#4DA3FF',
      mode: 'fill',
      speed: 3000,
      power: 32,
      passes: 1,
      interval: 0.1,
      angle: 0,
      outline: false,
      visible: true,
      output: true,
      note: '',
    },
    {
      id: 'layer_score',
      name: 'Разметка',
      color: '#FFD24D',
      mode: 'line',
      speed: 2000,
      power: 15,
      passes: 1,
      interval: 0.1,
      angle: 0,
      outline: false,
      visible: true,
      output: true,
      note: '',
    },
  ];
}

export function defaultSettings() {
  return {
    laserMode: 'M4',
    maxS: 1000,
    rapid: 6000,
    returnToOrigin: true,
    startX: 0,
    startY: 0,
    snap: 1,
    snapEnabled: true,
    showGrid: true,
    unit: 'mm',
  };
}

export function createDoc() {
  return {
    name: 'Новый макет',
    w: 300,
    h: 200,
    layers: defaultLayers(),
    objects: [],
    settings: defaultSettings(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function createPathObject({ subs, layerId, name = 'Контур', matrix = IDENTITY, id }) {
  return {
    id: id || uid('obj'),
    type: 'path',
    name,
    layerId,
    m: matrix.slice(),
    subs,
    hidden: false,
    locked: false,
  };
}

export function createTextObject({ text, layerId, size = 10, letterSpacing = 0, align = 'left', subs = [], width = 0, height = 0, matrix = IDENTITY, name }) {
  return {
    id: uid('txt'),
    type: 'text',
    name: name || String(text).slice(0, 32) || 'Текст',
    layerId,
    m: matrix.slice(),
    subs,
    text,
    fontSize: size,
    letterSpacing,
    align,
    width,
    height,
    hidden: false,
    locked: false,
  };
}

export function createImageObject({ src, pxW, pxH, w, h, layerId, name = 'Изображение', matrix = IDENTITY }) {
  return {
    id: uid('img'),
    type: 'image',
    name,
    layerId,
    m: matrix.slice(),
    subs: [],
    src,
    pxW,
    pxH,
    w,
    h,
    dpi: 254,
    imgMode: 'grayscale',
    threshold: 128,
    invert: false,
    hidden: false,
    locked: false,
  };
}

function numberOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function normalizeDoc(input) {
  const base = createDoc();
  if (!input || typeof input !== 'object') return base;
  const doc = {
    ...base,
    ...input,
    w: Math.max(20, numberOr(input.w, base.w)),
    h: Math.max(20, numberOr(input.h, base.h)),
    name: String(input.name || base.name).slice(0, 120),
    settings: { ...base.settings, ...(input.settings || {}) },
    layers: Array.isArray(input.layers) && input.layers.length ? input.layers.map(normalizeLayer) : base.layers,
    objects: Array.isArray(input.objects) ? input.objects.map(normalizeObject).filter(Boolean) : [],
  };
  doc.settings.snap = Math.max(0.1, numberOr(doc.settings.snap, 1));
  doc.settings.maxS = Math.max(1, Math.round(numberOr(doc.settings.maxS, 1000)));
  const layerIds = new Set(doc.layers.map((layer) => layer.id));
  for (const object of doc.objects) {
    if (!layerIds.has(object.layerId)) object.layerId = doc.layers[0].id;
  }
  return doc;
}

function normalizeLayer(layer, index) {
  const base = defaultLayers()[index] || defaultLayers()[0];
  return {
    ...base,
    ...layer,
    id: String(layer.id || uid('layer')),
    name: String(layer.name || `Слой ${index + 1}`).slice(0, 60),
    color: /^#[0-9a-fA-F]{6}$/.test(layer.color) ? layer.color.toUpperCase() : base.color,
    mode: layer.mode === 'fill' ? 'fill' : 'line',
    speed: Math.max(1, numberOr(layer.speed, base.speed)),
    power: Math.min(100, Math.max(0, numberOr(layer.power, base.power))),
    passes: Math.max(1, Math.min(50, Math.round(numberOr(layer.passes, 1)))),
    interval: Math.max(0.02, numberOr(layer.interval, 0.1)),
    angle: numberOr(layer.angle, 0),
    outline: Boolean(layer.outline),
    visible: layer.visible !== false,
    output: layer.output !== false,
  };
}

function normalizeObject(object) {
  if (!object || typeof object !== 'object') return null;
  const type = ['path', 'text', 'image'].includes(object.type) ? object.type : 'path';
  const m = Array.isArray(object.m) && object.m.length === 6 && object.m.every((n) => Number.isFinite(Number(n))) ? object.m.map(Number) : IDENTITY.slice();
  const base = {
    id: String(object.id || uid('obj')),
    type,
    name: String(object.name || 'Объект').slice(0, 80),
    layerId: String(object.layerId || ''),
    m,
    subs: Array.isArray(object.subs)
      ? object.subs
          .filter((s) => s && Array.isArray(s.pts) && s.pts.length >= 2)
          .map((s) => {
            const subpath = {
              closed: Boolean(s.closed),
              pts: s.pts.map(([x, y]) => [Number(x), Number(y)]),
            };
            if (Array.isArray(s.curve?.anchors) && s.curve.anchors.length >= 2) {
              subpath.curve = {
                anchors: s.curve.anchors.map((point) => [Number(point?.[0]) || 0, Number(point?.[1]) || 0]),
                handles: (s.curve.handles || []).slice(0, s.curve.anchors.length).map((handle) => ({
                  in: [Number(handle?.in?.[0]) || 0, Number(handle?.in?.[1]) || 0],
                  out: [Number(handle?.out?.[0]) || 0, Number(handle?.out?.[1]) || 0],
                })),
              };
              while (subpath.curve.handles.length < subpath.curve.anchors.length) subpath.curve.handles.push({ in: [0, 0], out: [0, 0] });
            }
            return subpath;
          })
      : [],
    hidden: Boolean(object.hidden),
    locked: Boolean(object.locked),
  };
  if (type === 'text') {
    return {
      ...base,
      text: String(object.text || 'Текст'),
      fontSize: Math.max(0.5, numberOr(object.fontSize, 10)),
      letterSpacing: numberOr(object.letterSpacing, 0),
      align: ['left', 'center', 'right'].includes(object.align) ? object.align : 'left',
      width: numberOr(object.width, 0),
      height: numberOr(object.height, 0),
    };
  }
  if (type === 'image') {
    return {
      ...base,
      src: String(object.src || ''),
      pxW: Math.max(1, numberOr(object.pxW, 1)),
      pxH: Math.max(1, numberOr(object.pxH, 1)),
      w: Math.max(0.5, numberOr(object.w, 10)),
      h: Math.max(0.5, numberOr(object.h, 10)),
      dpi: Math.max(50, numberOr(object.dpi, 254)),
      imgMode: ['grayscale', 'threshold', 'dither', 'floyd', 'jarvis', 'stucki', 'atkinson', 'sierra', 'burkes', 'smart', 'halftone', 'newsprint', 'sketch'].includes(object.imgMode) ? object.imgMode : 'grayscale',
      threshold: Math.max(0, Math.min(255, numberOr(object.threshold, 128))),
      imgBrightness: Math.max(-100, Math.min(100, numberOr(object.imgBrightness, 0))),
      imgContrast: Math.max(-90, Math.min(90, numberOr(object.imgContrast, 0))),
      imgGamma: Math.max(0.3, Math.min(2.5, numberOr(object.imgGamma, 1))),
      imgDot: Math.max(0.1, Math.min(5, numberOr(object.imgDot, 0.6))),
      imgAngle: Math.max(0, Math.min(180, numberOr(object.imgAngle, 45))),
      invert: Boolean(object.invert),
    };
  }
  return base;
}

export function serializeProject(doc) {
  const payload = {
    app: APP_ID,
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    doc: { ...doc, updatedAt: new Date().toISOString() },
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProject(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Файл проекта повреждён (не JSON)');
  }
  if (data?.app === APP_ID && data.doc) return normalizeDoc(data.doc);
  if (data?.layers && data?.objects) return normalizeDoc(data);
  throw new Error('Это не файл проекта LUCH');
}

export function exportSvg(doc) {
  const layers = new Map((doc.layers || []).map((layer) => [layer.id, layer]));
  const groups = new Map();
  for (const object of doc.objects || []) {
    if (object.hidden || object.type === 'image' || !object.subs?.length) continue;
    const layer = layers.get(object.layerId);
    if (!layer) continue;
    if (!groups.has(layer.id)) groups.set(layer.id, { layer, paths: [] });
    const world = transformSubs(object.subs, object.m);
    groups.get(layer.id).paths.push({ d: subsToSvgPath(world), name: object.name });
  }
  const parts = [];
  parts.push('<?xml version="1.0" encoding="UTF-8"?>');
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${doc.w}mm" height="${doc.h}mm" viewBox="0 0 ${doc.w} ${doc.h}">`);
  parts.push(`<g transform="translate(0 ${doc.h}) scale(1 -1)">`);
  for (const { layer, paths } of groups.values()) {
    parts.push(`<g id="layer-${escapeXml(layer.id)}" data-layer="${escapeXml(layer.name)}" fill="none" stroke="${layer.color}" stroke-width="0.25" stroke-linecap="round" stroke-linejoin="round">`);
    for (const path of paths) {
      parts.push(`  <path d="${path.d}"><title>${escapeXml(path.name)}</title></path>`);
    }
    parts.push('</g>');
  }
  parts.push('</g>');
  parts.push('</svg>');
  return parts.join('\n') + '\n';
}

function escapeXml(value) {
  return String(value).replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[ch]));
}

export function downloadText(text, filename) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function documentStats(doc) {
  let closed = 0;
  let open = 0;
  for (const object of doc.objects || []) {
    for (const s of object.subs || []) {
      if (s.closed) closed++;
      else open++;
    }
  }
  return { objects: doc.objects?.length || 0, layers: doc.layers?.length || 0, closed, open };
}

export function objectBounds(object) {
  if (!object) return null;
  if (object.type === 'image') {
    const w = object.w || 0;
    const h = object.h || 0;
    const pts = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => [
      object.m[0] * x + object.m[2] * y + object.m[4],
      object.m[1] * x + object.m[3] * y + object.m[5],
    ]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  }
  return bboxOfSubs(object.subs, object.m);
}
