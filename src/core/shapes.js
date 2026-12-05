// Базовые фигуры. Локальные координаты — миллиметры, bbox начинается в (0, 0).
import { bboxOfSubs, cleanSubs, sub, translateSubs } from './geometry.js';

function normalize(subs) {
  const b = bboxOfSubs(subs);
  if (!b) return { subs: [], width: 0, height: 0 };
  if (Math.abs(b.minX) < 1e-9 && Math.abs(b.minY) < 1e-9) return { subs, width: b.width, height: b.height };
  const moved = translateSubs(subs, -b.minX, -b.minY);
  return { subs: moved, width: b.width, height: b.height };
}

// Растягивает контур ровно в заданный габарит (звёзды и многоугольники
// в исходном виде не касаются всех сторон описанного прямоугольника).
function fitToBox(subs, width, height) {
  const b = bboxOfSubs(subs);
  if (!b || b.width < 1e-9 || b.height < 1e-9) return { subs, width: b?.width || 0, height: b?.height || 0 };
  const sx = width / b.width;
  const sy = height / b.height;
  const scaled = subs.map((subpath) => ({
    closed: subpath.closed,
    pts: subpath.pts.map(([x, y]) => [x * sx, y * sy]),
  }));
  return { subs: scaled, width, height };
}

export function rectangle(width, height, radius = 0) {
  const w = Math.max(0.01, Math.abs(width));
  const h = Math.max(0.01, Math.abs(height));
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (r < 1e-6) {
    return normalize([sub([[0, 0], [w, 0], [w, h], [0, h]], true)]);
  }
  const pts = [];
  const steps = Math.max(4, Math.ceil(r * 4));
  const corner = (cx, cy, start, end) => {
    for (let i = 0; i <= steps; i++) {
      const a = start + ((end - start) * i) / steps;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  corner(w - r, r, -Math.PI / 2, 0);
  corner(w - r, h - r, 0, Math.PI / 2);
  corner(r, h - r, Math.PI / 2, Math.PI);
  corner(r, r, Math.PI, Math.PI * 1.5);
  return normalize([sub(pts, true)]);
}

export function ellipse(width, height) {
  const w = Math.max(0.01, Math.abs(width));
  const h = Math.max(0.01, Math.abs(height));
  const steps = Math.max(24, Math.min(360, Math.ceil(Math.max(w, h) * 6)));
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push([w / 2 + Math.cos(a) * (w / 2), h / 2 + Math.sin(a) * (h / 2)]);
  }
  return normalize([sub(pts, true)]);
}

export function regularPolygon(sides, width, height) {
  const n = Math.max(3, Math.min(64, Math.round(sides)));
  const w = Math.max(0.01, Math.abs(width));
  const h = Math.max(0.01, Math.abs(height));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    pts.push([w / 2 + Math.cos(a) * (w / 2), h / 2 + Math.sin(a) * (h / 2)]);
  }
  return fitToBox(normalize([sub(pts, true)]).subs, w, h);
}

export function star(points, innerRatio, width, height) {
  const n = Math.max(3, Math.min(48, Math.round(points)));
  const ratio = Math.max(0.05, Math.min(0.95, innerRatio));
  const w = Math.max(0.01, Math.abs(width));
  const h = Math.max(0.01, Math.abs(height));
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i / (n * 2)) * Math.PI * 2;
    const k = i % 2 === 0 ? 1 : ratio;
    pts.push([w / 2 + Math.cos(a) * (w / 2) * k, h / 2 + Math.sin(a) * (h / 2) * k]);
  }
  return fitToBox(normalize([sub(pts, true)]).subs, w, h);
}

export function line(x1, y1, x2, y2) {
  return normalize([sub([[x1, y1], [x2, y2]], false)]);
}

export function polyline(points, closed = false) {
  const cleaned = cleanSubs([sub(points.map((p) => [p[0], p[1]]), closed)]);
  return normalize(cleaned);
}

export function shapeSubs(kind, width, height, options = {}) {
  switch (kind) {
    case 'rect':
      return rectangle(width, height, options.radius || 0);
    case 'ellipse':
      return ellipse(width, height);
    case 'star':
      return star(options.points || 5, options.inner ?? 0.45, width, height);
    case 'polygon':
      return regularPolygon(options.sides || 6, width, height);
    case 'line':
      return line(0, 0, width, height);
    default:
      return rectangle(width, height, options.radius || 0);
  }
}
