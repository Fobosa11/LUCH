import { bboxOfSubs, mergeBoxes, objectBBox, polygonArea, ringCentroid } from './geometry.js';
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
