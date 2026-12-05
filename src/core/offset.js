// Офсет замкнутых контуров через ClipperOffset (Clipper 6.4.2, Boost Software License).
// Координаты Clipper — целые, поэтому миллиметры масштабируются на OFFSET_SCALE.
import ClipperLib from '../vendor/clipper.cjs';
import { bboxOfSubs, groupRings, polygonArea } from './geometry.js';

const SCALE = 10000; // 0.0001 мм

function ringForClipper(ring, outer) {
  const pts = ring.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
  if (pts.length && (pts[0].X !== pts[pts.length - 1].X || pts[0].Y !== pts[pts.length - 1].Y)) {
    pts.push({ X: pts[0].X, Y: pts[0].Y });
  }
  let area = polygonArea(ring);
  const wantPositive = outer;
  if ((area > 0) !== wantPositive) pts.reverse();
  return pts;
}

function clipperToSubs(paths) {
  const subs = [];
  for (const path of paths) {
    const pts = path.map((point) => [point.X / SCALE, point.Y / SCALE]);
    if (pts.length > 1) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9) pts.pop();
    }
    if (pts.length >= 3) subs.push({ closed: true, pts });
  }
  return subs;
}

/**
 * @param {Array} subs замкнутые/открытые контуры в мировых мм
 * @param {number} distance мм, >0 наружу, <0 внутрь
 * @param {{join?: 'round'|'miter'|'square', miterLimit?: number}} options
 */
export function offsetSubs(subs, distance, options = {}) {
  const polygons = groupRings(subs.filter((subpath) => subpath.closed));
  if (!polygons.length) return { subs: [], error: 'Нет замкнутых контуров' };
  if (Math.abs(distance) < 1e-6) return { subs: subs.filter((subpath) => subpath.closed).map((s) => ({ closed: true, pts: s.pts.map((p) => p.slice()) })) };

  const paths = [];
  for (const polygon of polygons) {
    paths.push(ringForClipper(polygon.outer, true));
    for (const hole of polygon.holes) paths.push(ringForClipper(hole, false));
  }

  const join = options.join === 'miter' ? ClipperLib.JoinType.jtMiter : options.join === 'square' ? ClipperLib.JoinType.jtSquare : ClipperLib.JoinType.jtRound;
  const co = new ClipperLib.ClipperOffset(Math.max(0, Number(options.miterLimit) || 2), 0.01 * SCALE);
  co.AddPaths(paths, join, ClipperLib.EndType.etClosedPolygon);
  const solution = new ClipperLib.Paths();
  co.Execute(solution, distance * SCALE);
  const result = clipperToSubs(solution);
  if (!result.length) {
    return { subs: [], error: distance > 0 ? 'Не удалось построить наружный контур' : 'Внутренний контур не помещается в фигуру' };
  }
  result.bbox = bboxOfSubs(result);
  return { subs: result, bbox: result.bbox };
}

export function offsetPolygonCheck() {
  return typeof ClipperLib.ClipperOffset === 'function';
}
