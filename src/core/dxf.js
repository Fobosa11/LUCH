// Импорт DXF (LINE, CIRCLE, ARC, LWPOLYLINE, POLYLINE, ELLIPSE, SPLINE-приближение).
import { cleanSubs, sub, bboxOfSubs } from './geometry.js';

const ACI = {
  1: '#FF0000',
  2: '#FFFF00',
  3: '#00FF00',
  4: '#00FFFF',
  5: '#0000FF',
  6: '#FF00FF',
  7: '#000000',
  8: '#808080',
  9: '#C0C0C0',
  30: '#FF7F00',
  250: '#333333',
  251: '#505050',
  252: '#696969',
  253: '#828282',
  254: '#BEBEBE',
  255: '#FFFFFF',
};

function pairs(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isFinite(code)) continue;
    out.push([code, lines[i + 1] ?? '']);
  }
  return out;
}

function entityList(items) {
  const entities = [];
  let current = null;
  for (const [code, value] of items) {
    if (code === 0) {
      if (current) entities.push(current);
      current = new Entity(value.trim().toUpperCase(), []);
    } else if (current) current.pairs.push([code, value]);
  }
  if (current) entities.push(current);
  return entities;
}

class Entity {
  constructor(type, pairs) {
    this.type = type;
    this.pairs = pairs;
  }
  get(code, fallback = null) {
    for (const [c, v] of this.pairs) if (c === code) return v;
    return fallback;
  }
  num(code, fallback = 0) {
    const v = this.get(code);
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  all(code) {
    return this.pairs.filter(([c]) => c === code).map(([, v]) => v);
  }
}

function arcPoints(cx, cy, r, startDeg, endDeg, tolerance) {
  let start = (startDeg * Math.PI) / 180;
  let end = (endDeg * Math.PI) / 180;
  while (end < start) end += Math.PI * 2;
  let sweep = end - start;
  if (sweep > Math.PI * 2) sweep = Math.PI * 2;
  const stepAngle = r > tolerance ? 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / r))) : Math.PI / 8;
  const steps = Math.max(4, Math.min(512, Math.ceil(sweep / Math.max(0.01, stepAngle))));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

function ellipsePoints(cx, cy, mx, my, ratio, t0, t1) {
  const major = Math.hypot(mx, my);
  if (major < 1e-9) return [];
  const minor = major * Math.abs(ratio);
  const rot = Math.atan2(my, mx);
  let start = t0;
  let end = t1;
  if (end <= start) end += Math.PI * 2;
  const sweep = end - start;
  const steps = Math.max(8, Math.min(512, Math.ceil((Math.abs(sweep) / (Math.PI * 2)) * 180)));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = start + (sweep * i) / steps;
    const x = cx + Math.cos(t) * major * Math.cos(rot) - Math.sin(t) * minor * Math.sin(rot);
    const y = cy + Math.cos(t) * major * Math.sin(rot) + Math.sin(t) * minor * Math.cos(rot);
    pts.push([x, y]);
  }
  return pts;
}

function bulgePoints(p1, p2, bulge, tolerance) {
  if (!bulge || Math.abs(bulge) < 1e-9) return [[p2[0], p2[1]]];
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [[x2, y2]];
  const theta = 4 * Math.atan(bulge);
  const h = (chord / 2) * Math.tan(theta / 2);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const cx = mx - (dy / chord) * h;
  const cy = my + (dx / chord) * h;
  const r = Math.hypot(x1 - cx, y1 - cy);
  let a0 = Math.atan2(y1 - cy, x1 - cx);
  let a1 = Math.atan2(y2 - cy, x2 - cx);
  if (theta > 0) {
    while (a1 <= a0) a1 += Math.PI * 2;
  } else {
    while (a1 >= a0) a1 -= Math.PI * 2;
  }
  const sweep = a1 - a0;
  const stepAngle = r > tolerance ? 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / r))) : Math.PI / 8;
  const steps = Math.max(4, Math.min(256, Math.ceil(Math.abs(sweep) / Math.max(0.01, stepAngle))));
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const a = a0 + (sweep * i) / steps;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

export function importDxf(text, options = {}) {
  const tolerance = options.tolerance ?? 0.05;
  const items = pairs(text);
  if (!items.length) throw new Error('Файл DXF пуст или повреждён');

  let unitScale = 1;
  for (let i = 0; i < items.length - 1; i++) {
    if (items[i][1].trim() === '$INSUNITS') {
      const value = Number(items[i + 1][1]);
      if (value === 1) unitScale = 25.4;
      else if (value === 2) unitScale = 304.8;
      else if (value === 4) unitScale = 1;
      else if (value === 5) unitScale = 10;
      else if (value === 6) unitScale = 1000;
      break;
    }
  }

  const startIndex = items.findIndex(([c, v]) => c === 2 && v.trim().toUpperCase() === 'ENTITIES');
  const section = startIndex >= 0 ? items.slice(startIndex + 1) : items;
  const rawEntities = entityList(section);
  const warnings = [];
  const groups = new Map();
  const itemsOut = [];
  const polylines = new Map();
  const layerColors = new Map();

  // Таблица LAYER: имя слоя и цвет ACI.
  for (const entity of entityList(items)) {
    if (entity.type !== 'LAYER') continue;
    const name = entity.get(2, '').trim();
    if (!name) continue;
    const aci = Math.abs(entity.num(62, 7));
    layerColors.set(name.toUpperCase(), ACI[aci] || '#000000');
  }

  const add = (color, pts, closed, layerName = '0') => {
    if (pts.length < 2) return;
    const scaled = pts.map(([x, y]) => [x * unitScale, y * unitScale]);
    const cleaned = cleanSubs([sub(scaled, closed)])[0];
    if (!cleaned) return;
    const key = color;
    if (!groups.has(key)) groups.set(key, { color, name: `DXF ${key}`, subs: [] });
    groups.get(key).subs.push(cleaned);
    const layerColor = layerColors.get(String(layerName).toUpperCase()) || '#000000';
    itemsOut.push({
      color,
      layerColor,
      layerName: String(layerName || '0'),
      layerKey: `dxf:${layerName || '0'}`,
      name: `DXF ${layerName || '0'}`,
      subs: [cleaned],
    });
  };

  const colorOf = (entity) => {
    const layerName = entity.get(8, '0');
    const layerColor = layerColors.get(String(layerName).toUpperCase()) || '#000000';
    const code = entity.num(62, 0);
    if (code === 256 || code === 0) return layerColor;
    return ACI[code] || layerColor;
  };

  for (const entity of rawEntities) {
    const type = entity.type;
    const color = colorOf(entity);
    const layerName = entity.get(8, '0');
    if (type === 'LINE') {
      add(color, [[entity.num(10), entity.num(20)], [entity.num(11), entity.num(21)]], false, layerName);
    } else if (type === 'CIRCLE') {
      const r = entity.num(40);
      if (r > 0) add(color, arcPoints(entity.num(10), entity.num(20), r, 0, 360, tolerance), true, layerName);
    } else if (type === 'ARC') {
      const r = entity.num(40);
      if (r > 0) add(color, arcPoints(entity.num(10), entity.num(20), r, entity.num(50), entity.num(51), tolerance), false, layerName);
    } else if (type === 'LWPOLYLINE') {
      const flags = entity.num(70);
      const closed = Boolean(flags & 1);
      const pts = [];
      let current = null;
      const vertices = [];
      for (const [code, value] of entity.pairs) {
        if (code === 10) {
          vertices.push({ x: Number(value), y: 0, bulge: 0 });
          current = vertices[vertices.length - 1];
        } else if (code === 20 && current) current.y = Number(value);
        else if (code === 42 && current) current.bulge = Number(value);
      }
      for (let i = 0; i < vertices.length; i++) {
        const p = vertices[i];
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        if (pts.length === 0) pts.push([p.x, p.y]);
        const next = vertices[(i + 1) % vertices.length];
        if (i + 1 < vertices.length || closed) {
          if (p.bulge) {
            for (const q of bulgePoints([p.x, p.y], [next.x, next.y], p.bulge, tolerance)) pts.push(q);
          } else if (i + 1 < vertices.length || closed) {
            if (i + 1 < vertices.length) pts.push([next.x, next.y]);
          }
        }
      }
      add(color, pts, closed, layerName);
    } else if (type === 'POLYLINE') {
      const id = entity.get(5) || `${rawEntities.indexOf(entity)}`;
      polylines.set(id, {
        color,
        layerName,
        closed: Boolean(entity.num(70) & 1),
        pts: [],
      });
    } else if (type === 'VERTEX') {
      const owner = entity.get(330) || null;
      let target = owner ? polylines.get(owner) : null;
      if (!target) target = [...polylines.values()][polylines.size - 1];
      if (target) target.pts.push([entity.num(10), entity.num(20)]);
    } else if (type === 'SEQEND') {
      for (const poly of polylines.values()) {
        if (poly.pts.length > 1 && !poly.done) {
          add(poly.color, poly.pts, poly.closed, poly.layerName);
          poly.done = true;
        }
      }
    } else if (type === 'ELLIPSE') {
      const ratio = entity.num(40, 1);
      const t0 = entity.num(41, 0);
      const t1 = entity.num(42, Math.PI * 2);
      const pts = ellipsePoints(entity.num(10), entity.num(20), entity.num(11), entity.num(21), ratio, t0, t1);
      add(color, pts, Math.abs(t1 - t0) >= Math.PI * 2 - 1e-6, layerName);
    } else if (type === 'SPLINE') {
      const xs = entity.all(10).map(Number);
      const ys = entity.all(20).map(Number);
      const pts = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
      if (pts.length > 1) {
        add(color, pts, false, layerName);
        warnings.push('SPLINE импортирован как ломаная');
      }
    } else if (['INSERT', 'TEXT', 'MTEXT', 'DIMENSION', 'HATCH', 'LEADER'].includes(type)) {
      warnings.push(`Элемент DXF «${type}» не поддерживается`);
    }
  }

  for (const poly of polylines.values()) {
    if (!poly.done && poly.pts.length > 1) add(poly.color, poly.pts, poly.closed, poly.layerName);
  }

  const allSubs = [...groups.values()].flatMap((g) => g.subs);
  const bbox = bboxOfSubs(allSubs);
  if (!bbox) warnings.push('В DXF не найдено поддерживаемых контуров');
  return {
    groups: [...groups.values()],
    items: itemsOut,
    width: bbox?.width || 0,
    height: bbox?.height || 0,
    bbox,
    warnings,
    unitScale,
  };
}
