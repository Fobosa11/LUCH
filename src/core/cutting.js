import polygonClipping from 'polygon-clipping';
import { bboxOfSubs, groupRings, mergeBoxes, objectBBox, polygonArea, ringCentroid, transformSubs } from './geometry.js';
import { IDENTITY, apply, multiply, rotation, translation } from './matrix.js';

export function nearestNeighborOrder(items, start = [0, 0]) {
  const remaining = (items || []).map((item, index) => ({ item, index }));
  const ordered = [];
  let [cx, cy] = start;
  while (remaining.length) {
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const box = remaining[i].item?.bbox;
      const px = box ? box.cx : cx;
      const py = box ? box.cy : cy;
      const distance = Math.hypot(px - cx, py - cy);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    const entry = remaining.splice(best, 1)[0];
    ordered.push(entry.item);
    if (entry.item?.bbox) {
      cx = entry.item.bbox.cx;
      cy = entry.item.bbox.cy;
    }
  }
  return ordered;
}

export function nestGrid(objects, bedWidth, bedHeight, options = {}) {
  const gap = Math.max(0, Number(options.gap) || 3);
  const rotations = Array.isArray(options.rotations) ? options.rotations : options.rotations === false ? [0] : [0, 90];
  const placed = [];
  let cursorX = gap;
  let cursorY = gap;
  let rowHeight = 0;
  for (const object of objects || []) {
    if (!object || object.hidden) continue;
    const box = objectBBox(object);
    if (!box) continue;
    let width = box.width;
    let height = box.height;
    let angle = 0;
    let bestScore = Infinity;
    for (const candidate of rotations) {
      const rotated = candidate === 90 || candidate === 270;
      const candidateWidth = rotated ? box.height : box.width;
      const candidateHeight = rotated ? box.width : box.height;
      if (candidateWidth > bedWidth - 2 * gap || candidateHeight > bedHeight - 2 * gap) continue;
      // Для полочной раскладки важнее минимальная высота, затем ширина.
      const score = candidateHeight * 10000 + candidateWidth;
      if (score < bestScore) {
        bestScore = score;
        width = candidateWidth;
        height = candidateHeight;
        angle = candidate;
      }
    }
    if (!Number.isFinite(bestScore)) {
      return { placed, overflow: (objects || []).length - placed.length, utilization: calculateUtilization(placed, bedWidth, bedHeight) };
    }
    if (cursorX + width + gap > bedWidth) {
      cursorX = gap;
      cursorY += rowHeight + gap;
      rowHeight = 0;
    }
    if (cursorY + height + gap > bedHeight) {
      return { placed, overflow: (objects || []).length - placed.length, utilization: calculateUtilization(placed, bedWidth, bedHeight) };
    }
    const dx = cursorX - box.minX;
    const dy = cursorY - box.minY;
    placed.push({
      object,
      dx,
      dy,
      angle,
      bbox: { minX: cursorX, minY: cursorY, maxX: cursorX + width, maxY: cursorY + height, width, height, cx: cursorX + width / 2, cy: cursorY + height / 2 },
    });
    cursorX += width + gap;
    rowHeight = Math.max(rowHeight, height);
  }
  return { placed, overflow: 0, utilization: calculateUtilization(placed, bedWidth, bedHeight) };
}

export function calculateUtilization(placed, bedWidth, bedHeight) {
  if (!(bedWidth > 0) || !(bedHeight > 0)) return 0;
  const used = (placed || []).reduce((sum, entry) => sum + Math.max(0, entry.bbox?.width || 0) * Math.max(0, entry.bbox?.height || 0), 0);
  return Math.max(0, Math.min(1, used / (bedWidth * bedHeight)));
}

function closeRing(ring) {
  if (!ring?.length) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) return [...ring, [first[0], first[1]]];
  return ring;
}

function localOuterRings(object) {
  const world = transformSubs(object.subs || [], object.m);
  const polygons = groupRings(world.filter((subpath) => subpath.closed));
  const rings = polygons.map((polygon) => closeRing(polygon.outer)).filter((ring) => ring.length >= 4);
  if (rings.length) return rings;
  const box = objectBBox(object);
  if (!box) return [];
  return [closeRing([[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]])];
}

function rotateRing(ring, angle) {
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return ring.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
}

function ringBox(rings) {
  const points = rings.flat();
  if (!points.length) return null;
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function polygonsOverlap(a, b, boxA, boxB) {
  if (boxA.maxX <= boxB.minX || boxB.maxX <= boxA.minX || boxA.maxY <= boxB.minY || boxB.maxY <= boxA.minY) return false;
  try {
    const intersection = polygonClipping.intersect([a], [b]);
    if (!intersection.length) return false;
    return intersection.some((polygon) => (polygon[0] ? Math.abs(polygonArea(polygon[0])) > 0.01 : false));
  } catch {
    return true;
  }
}

// Полигональная раскладка: bbox-отсев + реальная проверка пересечения
// через polygon-clipping. Не NFP-библиотека, но не оставляет детали
// «наложенными по bbox» и учитывает форму и поворот.
export function nestPolygons(objects, bedWidth, bedHeight, options = {}) {
  const gap = Math.max(0, Number(options.gap) || 3);
  const grid = Math.max(0.5, Number(options.grid) || 2);
  const rotations = Array.isArray(options.rotations) ? options.rotations : [0, 90, 180, 270];
  const entries = (objects || [])
    .filter((object) => object && !object.hidden)
    .map((object) => {
      const rings = localOuterRings(object);
      const box = ringBox(rings);
      return box ? { object, rings, box, area: box.width * box.height } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.area - a.area);
  const placed = [];
  for (const entry of entries) {
    let best = null;
    for (const angle of rotations) {
      const rotated = entry.rings.map((ring) => rotateRing(ring, angle));
      const box = ringBox(rotated);
      if (!box || box.width > bedWidth - 2 * gap || box.height > bedHeight - 2 * gap) continue;
      const normalized = rotated.map((ring) => ring.map(([x, y]) => [x - box.minX, y - box.minY]));
      for (let py = gap; py + box.height <= bedHeight - gap + 1e-6; py += grid) {
        for (let px = gap; px + box.width <= bedWidth - gap + 1e-6; px += grid) {
          const candidateBox = { minX: px, minY: py, maxX: px + box.width, maxY: py + box.height, width: box.width, height: box.height, cx: px + box.width / 2, cy: py + box.height / 2 };
          const collides = placed.some((other) => other.rings.some((a) => normalized.some((b) => polygonsOverlap(a, b, candidateBox, other.bbox))));
          if (collides) continue;
          best = { object: entry.object, angle, bbox: candidateBox, rings: normalized };
          break;
        }
        if (best) break;
      }
      if (best) break;
    }
    if (best) placed.push(best);
    else return { placed, overflow: entries.length - placed.length, utilization: calculateUtilization(placed, bedWidth, bedHeight) };
  }
  return { placed, overflow: 0, utilization: calculateUtilization(placed, bedWidth, bedHeight) };
}

export function createTabs(subpath, options = {}) {
  if (!subpath?.closed || !subpath.pts?.length) return [];
  const count = Math.max(2, Math.min(6, Math.round(Number(options.count) || 3)));
  const width = Math.max(0.2, Math.min(3, Number(options.width) || 1));
  const pts = subpath.pts;
  const lengths = [];
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    lengths.push({ a, b, length, start: total });
    total += length;
  }
  if (total <= 1e-6) return [];
  const tabs = [];
  for (let i = 0; i < count; i++) {
    const distance = total * ((i + 0.5) / count);
    for (const segment of lengths) {
      if (distance >= segment.start && distance <= segment.start + segment.length) {
        const t = segment.length > 1e-9 ? (distance - segment.start) / segment.length : 0;
        tabs.push({
          distance,
          width,
          startDistance: Math.max(0, distance - width / 2),
          endDistance: Math.min(total, distance + width / 2),
          point: [segment.a[0] + (segment.b[0] - segment.a[0]) * t, segment.a[1] + (segment.b[1] - segment.a[1]) * t],
        });
        break;
      }
    }
  }
  return tabs;
}
