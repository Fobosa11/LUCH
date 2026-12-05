// Геометрия: контуры, габариты, вложенность, расстояния.
import { apply, IDENTITY, multiply } from './matrix.js';

export function sub(points, closed = false) {
  return { pts: points, closed: Boolean(closed) };
}

export function cleanSubs(subs) {
  const out = [];
  for (const s of subs || []) {
    const pts = [];
    for (const p of s.pts || []) {
      const x = Number(p[0]);
      const y = Number(p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(last[0] - x, last[1] - y) > 1e-6) pts.push([x, y]);
    }
    if (s.closed && pts.length > 2) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6) pts.pop();
    }
    if (pts.length >= (s.closed ? 3 : 2)) out.push(sub(pts, s.closed));
  }
  return out;
}

export function transformSubs(subs, m = IDENTITY) {
  if (!m || m === IDENTITY) return (subs || []).map((s) => sub(s.pts.map((p) => p.slice()), s.closed));
  return (subs || []).map((s) => ({
    closed: s.closed,
    pts: s.pts.map(([x, y]) => apply(m, x, y)),
  }));
}

export function translateSubs(subs, dx, dy) {
  return subs.map((s) => ({ closed: s.closed, pts: s.pts.map(([x, y]) => [x + dx, y + dy]) }));
}

export function bboxOfPoints(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

export function bboxOfSubs(subs, m = IDENTITY) {
  const points = [];
  const matrix = m || IDENTITY;
  for (const s of subs || []) {
    for (const [x, y] of s.pts) points.push(apply(matrix, x, y));
  }
  return bboxOfPoints(points);
}

export function mergeBoxes(boxes) {
  const valid = boxes.filter(Boolean);
  if (!valid.length) return null;
  const minX = Math.min(...valid.map((b) => b.minX));
  const minY = Math.min(...valid.map((b) => b.minY));
  const maxX = Math.max(...valid.map((b) => b.maxX));
  const maxY = Math.max(...valid.map((b) => b.maxY));
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

export function objectBBox(obj) {
  if (!obj) return null;
  if (obj.type === 'image') {
    const w = obj.w || 10;
    const h = obj.h || 10;
    const pts = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => apply(obj.m || IDENTITY, x, y));
    return bboxOfPoints(pts);
  }
  return bboxOfSubs(obj.subs, obj.m);
}

export function selectionBBox(objects, ids) {
  const set = ids instanceof Set ? ids : new Set(ids || []);
  return mergeBoxes(objects.filter((o) => set.has(o.id) && !o.hidden).map(objectBBox));
}

export function polygonArea(points) {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function ringCentroid(points) {
  let x = 0;
  let y = 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const cross = p[0] * q[1] - q[0] * p[1];
    area += cross;
    x += (p[0] + q[0]) * cross;
    y += (p[1] + q[1]) * cross;
  }
  if (Math.abs(area) < 1e-9) {
    const b = bboxOfPoints(points);
    return [b.cx, b.cy];
  }
  return [x / (3 * area), y / (3 * area)];
}

export function pointInRing(point, ring) {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInRings(point, rings) {
  let inside = false;
  for (const ring of rings) if (pointInRing(point, ring)) inside = !inside;
  return inside;
}

// Группирует замкнутые контуры в полигоны с дырками (чётность вложенности).
export function groupRings(subs) {
  const rings = [];
  for (const s of subs || []) {
    if (!s.closed || s.pts.length < 3) continue;
    const area = Math.abs(polygonArea(s.pts));
    if (area < 1e-7) continue;
    rings.push({ pts: s.pts, area, depth: 0 });
  }
  rings.sort((a, b) => b.area - a.area);

  for (const ring of rings) {
    const probe = ring.pts[0];
    let depth = 0;
    for (const other of rings) {
      if (other === ring || other.area <= ring.area) continue;
      if (pointInRing(probe, other.pts)) depth++;
    }
    ring.depth = depth;
  }

  const polygons = rings
    .filter((ring) => ring.depth % 2 === 0)
    .map((ring) => ({ ring, outer: ring.pts, holes: [] }));

  for (const ring of rings) {
    if (ring.depth % 2 === 0) continue;
    const probe = ring.pts[0];
    let parent = null;
    for (const poly of polygons) {
      if (poly.ring.depth !== ring.depth - 1) continue;
      if (pointInRing(probe, poly.outer)) {
        parent = poly;
        break;
      }
    }
    if (parent) parent.holes.push(ring.pts);
  }
  return polygons.map(({ outer, holes }) => ({ outer, holes }));
}

export function distancePointToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distanceToSubs(point, subs, m = IDENTITY) {
  let best = Infinity;
  for (const s of subs || []) {
    const pts = s.pts;
    const n = pts.length;
    const count = s.closed ? n : n - 1;
    for (let i = 0; i < count; i++) {
      const [ax, ay] = apply(m, pts[i][0], pts[i][1]);
      const [bx, by] = apply(m, pts[(i + 1) % n][0], pts[(i + 1) % n][1]);
      const d = distancePointToSegment(point[0], point[1], ax, ay, bx, by);
      if (d < best) best = d;
    }
  }
  return best;
}

export function hitObject(point, object, tolerance = 0.5) {
  if (!object || object.hidden) return false;
  if (object.type === 'image' || object.type === 'text') {
    const b = objectBBox(object);
    if (!b) return false;
    return point[0] >= b.minX - tolerance && point[0] <= b.maxX + tolerance && point[1] >= b.minY - tolerance && point[1] <= b.maxY + tolerance;
  }
  const b = objectBBox(object);
  if (!b) return false;
  if (point[0] < b.minX - tolerance || point[0] > b.maxX + tolerance || point[1] < b.minY - tolerance || point[1] > b.maxY + tolerance) return false;
  const subs = object.subs.map((s) => ({ closed: s.closed, pts: s.pts.map(([x, y]) => apply(object.m, x, y)) }));
  if (distanceToSubs(point, subs, IDENTITY) <= tolerance) return true;
  for (const s of subs) if (s.closed && pointInRing(point, s.pts)) return true;
  return false;
}

export function subsToSvgPath(subs) {
  const parts = [];
  for (const s of subs || []) {
    if (!s.pts.length) continue;
    parts.push(`M ${fmt(s.pts[0][0])} ${fmt(s.pts[0][1])}`);
    for (let i = 1; i < s.pts.length; i++) parts.push(`L ${fmt(s.pts[i][0])} ${fmt(s.pts[i][1])}`);
    if (s.closed) parts.push('Z');
  }
  return parts.join(' ');
}

function fmt(v) {
  return Number(v.toFixed(3)).toString();
}

export function translateMatrix(m, dx, dy) {
  return multiply([1, 0, 0, 1, dx, dy], m);
}
