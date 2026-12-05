// Импорт EPS/PostScript: простые векторные пути (moveto/lineto/curveto/arc).
// Сложные эффекты Illustrator не поддерживаются — только контуры.
import { cleanSubs, sub, bboxOfSubs } from './geometry.js';

const PT_TO_MM = 25.4 / 72;

function colorOf(operands, mode) {
  if (mode === 'rgb' && operands.length >= 3) {
    const [r, g, b] = operands.slice(-3).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255));
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  }
  if (mode === 'cmyk' && operands.length >= 4) {
    const [c, m, y, k] = operands.slice(-4).map((v) => Math.max(0, Math.min(1, v)));
    const r = 255 * (1 - c) * (1 - k);
    const g = 255 * (1 - m) * (1 - k);
    const b = 255 * (1 - y) * (1 - k);
    return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  }
  if (mode === 'gray' && operands.length >= 1) {
    const value = Math.round(Math.max(0, Math.min(1, operands[operands.length - 1])) * 255);
    return `#${value.toString(16).padStart(2, '0').repeat(3)}`.toUpperCase();
  }
  return '#000000';
}

export function importEps(text, options = {}) {
  const warnings = [];
  const bboxMatch = text.match(/%%(?:HiRes)?BoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/);
  let bbox = bboxMatch ? bboxMatch.slice(1, 5).map(Number) : null;
  if (!bbox || !bbox.every(Number.isFinite)) {
    bbox = null;
    warnings.push('В EPS не найден BoundingBox — размер может быть неточным');
  }
  const offsetX = bbox ? bbox[0] : 0;
  const offsetY = bbox ? bbox[1] : 0;

  const tokens = text.match(/[A-Za-z]+|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  const stack = [];
  const state = { color: '#000000', lineWidth: 1 };
  const stateStack = [];
  let current = [0, 0];
  let start = [0, 0];
  let pts = [];
  const subs = [];

  const flush = (close) => {
    if (pts.length > 1) subs.push(sub(pts, close));
    pts = [];
  };
  const moveTo = (x, y) => {
    flush(false);
    current = [x, y];
    start = current;
    pts = [[x, y]];
  };
  const lineTo = (x, y) => {
    if (!pts.length) pts.push([current[0], current[1]]);
    current = [x, y];
    pts.push([x, y]);
  };
  const curveTo = (c1x, c1y, c2x, c2y, x, y) => {
    if (!pts.length) pts.push([current[0], current[1]]);
    const steps = 18;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const px = u * u * u * current[0] + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x;
      const py = u * u * u * current[1] + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y;
      pts.push([px, py]);
    }
    current = [x, y];
  };

  for (const token of tokens) {
    const number = Number(token);
    if (Number.isFinite(number)) {
      stack.push(number);
      continue;
    }
    const op = token.toLowerCase();
    if (op === 'newpath') {
      flush(false);
    } else if (op === 'moveto' || op === 'rmoveto') {
      const x = stack.pop();
      const y = stack.pop();
      if (Number.isFinite(x) && Number.isFinite(y)) moveTo(op === 'rmoveto' ? current[0] + y : y, op === 'rmoveto' ? current[1] + x : x);
      stack.length = 0;
    } else if (op === 'lineto' || op === 'rlineto') {
      const x = stack.pop();
      const y = stack.pop();
      if (Number.isFinite(x) && Number.isFinite(y)) lineTo(op === 'rlineto' ? current[0] + y : y, op === 'rlineto' ? current[1] + x : x);
      stack.length = 0;
    } else if (op === 'curveto' || op === 'rcurveto') {
      const x3 = stack.pop();
      const y3 = stack.pop();
      const x2 = stack.pop();
      const y2 = stack.pop();
      const x1 = stack.pop();
      const y1 = stack.pop();
      if ([x3, y3, x2, y2, x1, y1].every(Number.isFinite)) {
        if (op === 'rcurveto') curveTo(current[0] + x1, current[1] + y1, current[0] + x2, current[1] + y2, current[0] + x3, current[1] + y3);
        else curveTo(x1, y1, x2, y2, x3, y3);
      }
      stack.length = 0;
    } else if (op === 'closepath') {
      flush(true);
      current = start;
      stack.length = 0;
    } else if (op === 'stroke' || op === 'fill' || op === 'eofill') {
      flush(op !== 'stroke');
      stack.length = 0;
    } else if (op === 'setrgbcolor') {
      state.color = colorOf(stack, 'rgb');
      stack.length = 0;
    } else if (op === 'setcmykcolor') {
      state.color = colorOf(stack, 'cmyk');
      stack.length = 0;
    } else if (op === 'setgray') {
      state.color = colorOf(stack, 'gray');
      stack.length = 0;
    } else if (op === 'setlinewidth') {
      state.lineWidth = stack[stack.length - 1] || 1;
      stack.length = 0;
    } else if (op === 'gsave') {
      stateStack.push({ ...state });
      stack.length = 0;
    } else if (op === 'grestore') {
      Object.assign(state, stateStack.pop() || {});
      stack.length = 0;
    } else if (op === 'arc' || op === 'arcn' || op === 'arct') {
      warnings.push('Дуга PostScript пропущена');
      stack.length = 0;
    } else if (op === 'show' || op === 'ashow' || op === 'widthshow') {
      warnings.push('Текст PostScript не импортируется');
      stack.length = 0;
    } else if (['translate', 'scale', 'rotate', 'concat', 'clip', 'image', 'shfill'].includes(op)) {
      stack.length = 0;
    } else {
      stack.length = 0;
    }
  }
  flush(false);

  const scaled = subs.map((subpath) => ({
    closed: subpath.closed,
    pts: subpath.pts.map(([x, y]) => [(x - offsetX) * PT_TO_MM, (y - offsetY) * PT_TO_MM]),
  })).filter((subpath) => subpath.pts.length > 1);
  if (!scaled.length) warnings.push('В EPS не найдено поддерживаемых контуров');
  const info = bbox ? { width: (bbox[2] - bbox[0]) * PT_TO_MM, height: (bbox[3] - bbox[1]) * PT_TO_MM } : null;
  return {
    items: scaled.length ? [{ color: '#000000', layerColor: '#000000', layerName: 'EPS', layerKey: 'eps:1', name: 'EPS', subs: scaled }] : [],
    groups: scaled.length ? [{ color: '#000000', name: 'EPS', subs: scaled }] : [],
    width: info?.width || bboxOfSubs(scaled)?.width || 0,
    height: info?.height || bboxOfSubs(scaled)?.height || 0,
    bbox: info ? { minX: 0, minY: 0, maxX: info.width, maxY: info.height, width: info.width, height: info.height, cx: info.width / 2, cy: info.height / 2 } : bboxOfSubs(scaled),
    warnings,
  };
}
