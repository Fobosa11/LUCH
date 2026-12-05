// Импорт SVG: пути, фигуры, группы, трансформации, стили. Всё переводится в мм.
import { IDENTITY, multiply } from './matrix.js';
import { bboxOfSubs, cleanSubs, sub } from './geometry.js';

const UNIT_TO_MM = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96 };
const NAMED_COLORS = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  lime: '#00FF00',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  cyan: '#00FFFF',
  aqua: '#00FFFF',
  magenta: '#FF00FF',
  fuchsia: '#FF00FF',
  gray: '#808080',
  grey: '#808080',
  silver: '#C0C0C0',
  maroon: '#800000',
  olive: '#808000',
  navy: '#000080',
  purple: '#800080',
  teal: '#008080',
  orange: '#FFA500',
  brown: '#A52A2A',
  pink: '#FFC0CB',
};

export function parseLength(value) {
  if (value == null) return null;
  const match = String(value).trim().match(/^([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)\s*([a-zA-Z%]*)$/);
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isFinite(number)) return null;
  const unit = (match[2] || 'px').toLowerCase();
  if (unit === '%') return null;
  return number * (UNIT_TO_MM[unit] ?? UNIT_TO_MM.px);
}

export function normalizeColor(value) {
  if (value == null) return null;
  let color = String(value).trim().toLowerCase();
  if (!color || color === 'none' || color === 'transparent' || color.startsWith('url(')) return null;
  if (NAMED_COLORS[color]) return NAMED_COLORS[color];
  if (color.startsWith('#')) {
    const hex = color.slice(1);
    if (hex.length === 3) return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase();
    if (hex.length === 6) return `#${hex.toUpperCase()}`;
    if (hex.length === 8) return `#${hex.slice(0, 6).toUpperCase()}`;
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) {
    const parts = rgb[1].split(/[,\s/]+/).map((part) => part.trim()).filter(Boolean);
    if (parts.length >= 3) {
      const toByte = (part) => {
        if (part.endsWith('%')) return Math.round((parseFloat(part) / 100) * 255);
        return Math.round(parseFloat(part));
      };
      const [r, g, b] = parts.map(toByte);
      if ([r, g, b].every((n) => Number.isFinite(n))) {
        return `#${[r, g, b].map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
      }
    }
  }
  return null;
}

function parseTransform(text) {
  let matrix = IDENTITY;
  if (!text) return matrix;
  const re = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match;
  while ((match = re.exec(text))) {
    const name = match[1].toLowerCase();
    const args = match[2].split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
    let local = IDENTITY;
    if (name === 'matrix' && args.length >= 6) local = [args[0], args[1], args[2], args[3], args[4], args[5]];
    else if (name === 'translate' && args.length >= 1) local = [1, 0, 0, 1, args[0], args[1] || 0];
    else if (name === 'scale' && args.length >= 1) local = [args[0], 0, 0, args[1] ?? args[0], 0, 0];
    else if (name === 'rotate' && args.length >= 1) {
      const a = (args[0] * Math.PI) / 180;
      if (args.length >= 3) {
        const cx = args[1];
        const cy = args[2];
        local = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), cx - Math.cos(a) * cx + Math.sin(a) * cy, cy - Math.sin(a) * cx - Math.cos(a) * cy];
      } else local = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
    } else if (name === 'skewx' && args.length >= 1) local = [1, 0, Math.tan((args[0] * Math.PI) / 180), 1, 0, 0];
    else if (name === 'skewy' && args.length >= 1) local = [1, Math.tan((args[0] * Math.PI) / 180), 0, 1, 0, 0];
    matrix = multiply(matrix, local);
  }
  return matrix;
}

function parseStyleMap(text) {
  const map = {};
  if (!text) return map;
  for (const part of text.split(';')) {
    const [key, ...rest] = part.split(':');
    if (!key || !rest.length) continue;
    map[key.trim().toLowerCase()] = rest.join(':').trim();
  }
  return map;
}

function collectCss(root) {
  const rules = {};
  for (const style of root.querySelectorAll('style')) {
    const text = style.textContent || '';
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = re.exec(text))) {
      const declarations = parseStyleMap(match[2]);
      for (const selector of match[1].split(',')) {
        const trimmed = selector.trim();
        if (!trimmed.startsWith('.')) continue;
        const cls = trimmed.slice(1);
        rules[cls] = { ...(rules[cls] || {}), ...declarations };
      }
    }
  }
  return rules;
}

function styleFor(el, inherited, css) {
  const attrs = {};
  for (const attr of ['fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'opacity', 'display', 'visibility', 'color']) {
    if (el.hasAttribute(attr)) attrs[attr] = el.getAttribute(attr);
  }
  const classNames = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
  const cssStyle = {};
  for (const cls of classNames) Object.assign(cssStyle, css[cls] || {});
  const inline = parseStyleMap(el.getAttribute('style') || '');
  return { ...inherited, ...attrs, ...cssStyle, ...inline };
}

function readNumberPair(text) {
  const nums = String(text).trim().split(/[\s,]+/).map(Number);
  return { nums };
}

function arcToPoints(x1, y1, x2, y2, rx, ry, phiDeg, largeArc, sweep, tolerance) {
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx < 1e-9 || ry < 1e-9) return [[x2, y2]];
  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;
  let rx2 = rx * rx;
  let ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const lambda = x1p2 / rx2 + y1p2 / ry2;
  if (lambda > 1) {
    const k = Math.sqrt(lambda);
    rx *= k;
    ry *= k;
    rx2 = rx * rx;
    ry2 = ry * ry;
  }
  const numerator = rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2;
  const denominator = rx2 * y1p2 + ry2 * x1p2;
  const sign = largeArc !== sweep ? 1 : -1;
  const coef = denominator > 0 ? sign * Math.sqrt(Math.max(0, numerator / denominator)) : 0;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const vectorAngle = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    if (!len) return 0;
    let ang = Math.acos(Math.max(-1, Math.min(1, dot / len)));
    if (ux * vy - uy * vx < 0) ang = -ang;
    return ang;
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const theta1 = vectorAngle(1, 0, ux, uy);
  let delta = vectorAngle(ux, uy, vx, vy);
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  if (sweep && delta < 0) delta += Math.PI * 2;

  const radius = Math.max(0.0001, Math.min(rx, ry));
  const stepAngle = radius > tolerance ? 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / radius))) : Math.PI / 8;
  const segments = Math.max(4, Math.min(512, Math.ceil(Math.abs(delta) / Math.max(0.01, stepAngle))));
  const points = [];
  for (let i = 1; i <= segments; i++) {
    const theta = theta1 + (delta * i) / segments;
    const x = cx + rx * Math.cos(theta) * cosPhi - ry * Math.sin(theta) * sinPhi;
    const y = cy + rx * Math.cos(theta) * sinPhi + ry * Math.sin(theta) * cosPhi;
    points.push([x, y]);
  }
  return points;
}

function flattenCubic(p0, c1, c2, p1, tolerance, depth = 0) {
  const flatness = (a, b, c) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return Math.hypot(c[0] - a[0], c[1] - a[1]);
    return Math.abs((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / len;
  };
  if (depth > 12 || Math.max(flatness(p0, p1, c1), flatness(p0, p1, c2)) <= tolerance) return [p1];
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const p01 = mid(p0, c1);
  const p12 = mid(c1, c2);
  const p23 = mid(c2, p1);
  const p012 = mid(p01, p12);
  const p123 = mid(p12, p23);
  const p0123 = mid(p012, p123);
  return [
    ...flattenCubic(p0, p01, p012, p0123, tolerance, depth + 1),
    ...flattenCubic(p0123, p123, p23, p1, tolerance, depth + 1),
  ];
}

function flattenQuad(p0, c, p1, tolerance, depth = 0) {
  const c1 = [p0[0] + (2 / 3) * (c[0] - p0[0]), p0[1] + (2 / 3) * (c[1] - p0[1])];
  const c2 = [p1[0] + (2 / 3) * (c[0] - p1[0]), p1[1] + (2 / 3) * (c[1] - p1[1])];
  return flattenCubic(p0, c1, c2, p1, tolerance, depth);
}

export function parsePathData(d, tolerance = 0.05) {
  if (!d) return [];
  const tokens = String(d).match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0;
  let cmd = null;
  let cur = [0, 0];
  let start = [0, 0];
  let prevCubic = null;
  let prevQuad = null;
  let pts = [];
  const subs = [];
  const isCommand = (t) => /^[a-zA-Z]$/.test(t);
  const nextNumber = () => {
    while (i < tokens.length && isCommand(tokens[i])) i++;
    if (i >= tokens.length) return NaN;
    return Number(tokens[i++]);
  };
  const readPoint = () => {
    const x = nextNumber();
    const y = nextNumber();
    return [x, y];
  };
  const flush = (closed) => {
    if (pts.length > 1) subs.push(sub(pts, closed));
    pts = [];
  };

  while (i < tokens.length) {
    if (isCommand(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        if (pts.length) {
          flush(true);
          cur = start;
        }
        prevCubic = null;
        prevQuad = null;
        cmd = null;
        continue;
      }
    } else if (!cmd) {
      i++;
      continue;
    }
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;
    const base = rel ? cur : [0, 0];

    if (upper === 'M') {
      const x = nextNumber();
      const y = nextNumber();
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
      const p = [base[0] + x, base[1] + y];
      flush(false);
      pts = [[p[0], p[1]]];
      cur = p;
      start = p;
      prevCubic = prevQuad = null;
      cmd = rel ? 'l' : 'L';
      continue;
    }
    if (upper === 'L') {
      const x = nextNumber();
      const y = nextNumber();
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
      cur = [base[0] + x, base[1] + y];
      pts.push([cur[0], cur[1]]);
      prevCubic = prevQuad = null;
      continue;
    }
    if (upper === 'H') {
      const x = nextNumber();
      if (!Number.isFinite(x)) break;
      cur = [base[0] + x, cur[1]];
      pts.push([cur[0], cur[1]]);
      prevCubic = prevQuad = null;
      continue;
    }
    if (upper === 'V') {
      const y = nextNumber();
      if (!Number.isFinite(y)) break;
      cur = [cur[0], base[1] + y];
      pts.push([cur[0], cur[1]]);
      prevCubic = prevQuad = null;
      continue;
    }
    if (upper === 'C' || upper === 'S') {
      let c1;
      let c2;
      let end;
      if (upper === 'C') {
        c1 = readPoint();
        c2 = readPoint();
        end = readPoint();
        if (![...c1, ...c2, ...end].every(Number.isFinite)) break;
        c1 = [base[0] + c1[0], base[1] + c1[1]];
        c2 = [base[0] + c2[0], base[1] + c2[1]];
        end = [base[0] + end[0], base[1] + end[1]];
      } else {
        c2 = readPoint();
        end = readPoint();
        if (![...c2, ...end].every(Number.isFinite)) break;
        c1 = prevCubic ? [2 * cur[0] - prevCubic[0], 2 * cur[1] - prevCubic[1]] : cur;
        c2 = [base[0] + c2[0], base[1] + c2[1]];
        end = [base[0] + end[0], base[1] + end[1]];
      }
      for (const p of flattenCubic(cur, c1, c2, end, tolerance)) pts.push(p);
      prevCubic = c2;
      prevQuad = null;
      cur = end;
      continue;
    }
    if (upper === 'Q' || upper === 'T') {
      let c;
      let end;
      if (upper === 'Q') {
        c = readPoint();
        end = readPoint();
        if (![...c, ...end].every(Number.isFinite)) break;
        c = [base[0] + c[0], base[1] + c[1]];
        end = [base[0] + end[0], base[1] + end[1]];
      } else {
        end = readPoint();
        if (![...end].every(Number.isFinite)) break;
        c = prevQuad ? [2 * cur[0] - prevQuad[0], 2 * cur[1] - prevQuad[1]] : cur;
        end = [base[0] + end[0], base[1] + end[1]];
      }
      for (const p of flattenQuad(cur, c, end, tolerance)) pts.push(p);
      prevQuad = c;
      prevCubic = null;
      cur = end;
      continue;
    }
    if (upper === 'A') {
      const rx = nextNumber();
      const ry = nextNumber();
      const rot = nextNumber();
      const large = nextNumber();
      const sweep = nextNumber();
      const x = nextNumber();
      const y = nextNumber();
      if (![rx, ry, rot, large, sweep, x, y].every(Number.isFinite)) break;
      const end = [base[0] + x, base[1] + y];
      for (const p of arcToPoints(cur[0], cur[1], end[0], end[1], rx, ry, rot, Boolean(large), Boolean(sweep), tolerance)) pts.push(p);
      cur = end;
      prevCubic = prevQuad = null;
      continue;
    }
    i++;
  }
  flush(false);
  return cleanSubs(subs);
}

function roundedRectPoints(x, y, w, h, rx, ry) {
  rx = Math.min(Math.abs(rx), w / 2);
  ry = Math.min(Math.abs(ry), h / 2);
  if (rx < 1e-9 || ry < 1e-9) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const pts = [];
  const steps = 8;
  const corner = (cx, cy, a0, a1) => {
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
    }
  };
  corner(x + w - rx, y + ry, -Math.PI / 2, 0);
  corner(x + w - rx, y + h - ry, 0, Math.PI / 2);
  corner(x + rx, y + h - ry, Math.PI / 2, Math.PI);
  corner(x + rx, y + ry, Math.PI, Math.PI * 1.5);
  return pts;
}

function ellipsePoints(cx, cy, rx, ry, steps) {
  const n = steps || Math.max(32, Math.min(360, Math.ceil(Math.max(rx, ry) * 8)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

/**
 * @returns {{groups: Array<{color:string, name:string, subs:Array}>, items: Array, width:number, height:number, warnings:string[]}}
 */
export function importSvg(text, options = {}) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'image/svg+xml');
  const parserError = doc.querySelector('parsererror');
  if (parserError) throw new Error('Файл SVG повреждён или не является SVG');
  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== 'svg') throw new Error('Не найден корневой элемент <svg>');

  const widthAttr = root.getAttribute('width');
  const heightAttr = root.getAttribute('height');
  const viewBox = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const hasViewBox = viewBox.length === 4 && viewBox.every(Number.isFinite);

  let vb = hasViewBox ? viewBox.slice() : null;
  let widthMm = parseLength(widthAttr);
  let heightMm = parseLength(heightAttr);
  if (!vb) {
    if (widthMm == null && heightMm == null) throw new Error('В SVG не заданы размеры или viewBox');
    const w = widthMm ?? heightMm ?? 100;
    const h = heightMm ?? widthMm ?? 100;
    vb = [0, 0, w * (25.4 / 96), h * (25.4 / 96)];
    if (widthMm == null) widthMm = vb[2];
    if (heightMm == null) heightMm = vb[3];
  }
  if (widthMm == null) widthMm = (vb[2] * 25.4) / 96;
  if (heightMm == null) heightMm = (vb[3] * 25.4) / 96;
  if (!(widthMm > 0) || !(heightMm > 0)) throw new Error('Некорректные размеры SVG');

  const preserve = (root.getAttribute('preserveAspectRatio') || 'xMidYMid meet').trim();
  let sx = widthMm / vb[2];
  let sy = heightMm / vb[3];
  let offX = 0;
  let offY = 0;
  if (!preserve.startsWith('none')) {
    const s = Math.min(sx, sy);
    sx = s;
    sy = s;
    offX = (widthMm - vb[2] * s) / 2;
    offY = (heightMm - vb[3] * s) / 2;
  }
  const viewMatrix = [sx, 0, 0, -sy, -vb[0] * sx + offX, heightMm - offY + vb[1] * sy];

  const css = collectCss(doc);
  const groups = new Map();
  const items = [];
  const warnings = [];
  const skipped = new Set();
  let shapeCount = 0;

  const colorLabel = (color) => {
    const names = {
      '#000000': 'Чёрный', '#FFFFFF': 'Белый', '#FF0000': 'Красный', '#00FF00': 'Зелёный',
      '#0000FF': 'Синий', '#FFFF00': 'Жёлтый', '#00FFFF': 'Голубой', '#FF00FF': 'Пурпурный',
      '#FFA500': 'Оранжевый', '#808080': 'Серый',
    };
    return names[color] || `Цвет ${color}`;
  };

  const addGeometry = (subs, style, name, layer) => {
    if (!subs.length) return;
    const fillSpecified = style.fill !== undefined;
    const fillColor = normalizeColor(style.fill ?? '#000000');
    const strokeColor = normalizeColor(style.stroke ?? 'none');
    const fillOpacity = Number(String(style['fill-opacity'] ?? 1).replace('%', '')) / (String(style['fill-opacity'] ?? 1).includes('%') ? 100 : 1);
    const strokeOpacity = Number(String(style['stroke-opacity'] ?? 1).replace('%', '')) / (String(style['stroke-opacity'] ?? 1).includes('%') ? 100 : 1);
    const opacity = Number(String(style.opacity ?? 1).replace('%', '')) / (String(style.opacity ?? 1).includes('%') ? 100 : 1);
    if (opacity === 0) return;
    const openShape = subs.every((s) => !s.closed);
    let color = null;
    let useFill = false;
    if (fillSpecified && fillColor && fillOpacity > 0 && !(fillColor === '#FFFFFF' && !strokeColor)) {
      color = fillColor;
      useFill = true;
    } else if (strokeColor && strokeOpacity > 0 && parseFloat(style['stroke-width'] ?? 1) > 0) {
      color = strokeColor;
    } else if (!fillSpecified && !strokeColor && openShape) {
      color = '#000000';
    } else if (!fillSpecified && fillColor) {
      color = fillColor;
      useFill = true;
    }
    if (!color) return;
    const colorKey = color;
    if (!groups.has(colorKey)) groups.set(colorKey, { color, name: name || colorKey, subs: [] });
    const group = groups.get(colorKey);
    const layerName = layer?.name || colorLabel(color);
    const layerKey = layer?.key || `color:${color}`;
    const item = {
      color,
      name: name || layerName,
      layerName,
      layerKey,
      layerColor: layer?.color || color,
      subs: [],
    };
    for (const s of subs) {
      const pts = s.closed || useFill ? (s.pts.length > 2 ? [...s.pts, [s.pts[0][0], s.pts[0][1]]] : s.pts) : s.pts;
      const cleaned = cleanSubs([{ closed: useFill || s.closed, pts }])[0];
      if (cleaned) {
        if (useFill) cleaned.closed = true;
        group.subs.push(cleaned);
        item.subs.push(cleaned);
        shapeCount++;
      }
    }
    if (!item.subs.length) return;
    if (!layer?.color) {
      const existing = items.find((entry) => entry.layerKey === layerKey);
      if (existing) existing.layerColor = existing.layerColor || color;
    }
    items.push(item);
    if (name && group.name === group.color) group.name = name;
  };

  const transformFor = (el, parentMatrix) => {
    const local = parseTransform(el.getAttribute('transform') || '');
    return multiply(parentMatrix, local);
  };

  const walk = (el, parentMatrix, inherited, layer, depth = 0) => {
    if (depth > 40) return;
    const tag = el.localName.toLowerCase();
    if (['defs', 'clippath', 'mask', 'marker', 'pattern', 'filter', 'style', 'title', 'desc', 'metadata', 'script'].includes(tag)) return;
    const style = styleFor(el, inherited, css);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    const ctm = transformFor(el, parentMatrix);

    if (tag === 'svg' || tag === 'g' || tag === 'a' || tag === 'switch') {
      let nextLayer = layer;
      const label = el.getAttribute('inkscape:label')
        || el.getAttribute('data-layer')
        || el.getAttribute('data-name')
        || el.getAttribute('aria-label')
        || el.getAttribute('id');
      if (label && tag !== 'svg') {
        nextLayer = {
          key: `layer:${label}`,
          name: String(label).replace(/[_-]+/g, ' ').slice(0, 60).trim() || 'Слой',
          color: layer?.color || null,
        };
      }
      for (const child of el.children) walk(child, ctm, style, nextLayer, depth + 1);
      return;
    }
    if (tag === 'use') {
      const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
      const id = href.replace(/^#/, '');
      const target = id ? doc.getElementById(id) : null;
      if (!target) {
        warnings.push('Не найден элемент <use>');
        return;
      }
      const x = Number(el.getAttribute('x') || 0);
      const y = Number(el.getAttribute('y') || 0);
      const useMatrix = multiply(ctm, [1, 0, 0, 1, x, y]);
      walk(target, useMatrix, style, layer, depth + 1);
      return;
    }

    const name = el.getAttribute('id') || tag;
    if (tag === 'path') {
      const subs = parsePathData(el.getAttribute('d') || '', 0.05 / Math.max(1e-6, Math.max(sx, sy))).map((s) => ({
        closed: s.closed,
        pts: s.pts.map(([x, y]) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]),
      }));
      addGeometry(subs, style, name, layer);
      return;
    }
    if (tag === 'rect') {
      const x = Number(el.getAttribute('x') || 0);
      const y = Number(el.getAttribute('y') || 0);
      const w = Number(el.getAttribute('width') || 0);
      const h = Number(el.getAttribute('height') || 0);
      if (w <= 0 || h <= 0) return;
      const rxAttr = el.getAttribute('rx');
      const ryAttr = el.getAttribute('ry');
      let rx = rxAttr != null ? Number(rxAttr) : ryAttr != null ? Number(ryAttr) : 0;
      let ry = ryAttr != null ? Number(ryAttr) : rx;
      const pts = roundedRectPoints(x, y, w, h, rx, ry);
      addGeometry(transformPoly(pts, ctm, true), style, name, layer);
      return;
    }
    if (tag === 'circle' || tag === 'ellipse') {
      const cx = Number(el.getAttribute('cx') || 0);
      const cy = Number(el.getAttribute('cy') || 0);
      const rx = tag === 'circle' ? Number(el.getAttribute('r') || 0) : Number(el.getAttribute('rx') || 0);
      const ry = tag === 'circle' ? rx : Number(el.getAttribute('ry') || 0);
      if (rx <= 0 || ry <= 0) return;
      addGeometry(transformPoly(ellipsePoints(cx, cy, rx, ry), ctm, true), style, name, layer);
      return;
    }
    if (tag === 'line') {
      const x1 = Number(el.getAttribute('x1') || 0);
      const y1 = Number(el.getAttribute('y1') || 0);
      const x2 = Number(el.getAttribute('x2') || 0);
      const y2 = Number(el.getAttribute('y2') || 0);
      addGeometry(transformPoly([[x1, y1], [x2, y2]], ctm, false), style, name, layer);
      return;
    }
    if (tag === 'polyline' || tag === 'polygon') {
      const nums = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      const pts = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
      if (pts.length < 2) return;
      addGeometry(transformPoly(pts, ctm, tag === 'polygon'), style, name, layer);
      return;
    }
    if (tag === 'text' || tag === 'image' || tag === 'foreignobject') {
      skipped.add(tag);
      return;
    }
    for (const child of el.children) walk(child, ctm, style, layer, depth + 1);
  };

  const transformPoly = (pts, ctm, closed) => [
    {
      closed: Boolean(closed),
      pts: pts.map(([x, y]) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]),
    },
  ];

  for (const child of root.children) walk(child, viewMatrix, {}, null, 0);

  for (const tag of skipped) warnings.push(`Элемент <${tag}> пропущен: текст и картинки лучше добавлять в LUCH отдельно`);
  if (!items.length) warnings.push('В файле не найдено векторных контуров');

  const result = {
    groups: [...groups.values()],
    items,
    width: widthMm,
    height: heightMm,
    viewBox: vb,
    warnings,
  };
  const all = result.items.flatMap((item) => item.subs);
  const bbox = bboxOfSubs(all);
  result.bbox = bbox;
  return result;
}

export function svgContentBounds(svgText) {
  return importSvg(svgText).bbox;
}
