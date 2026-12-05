// Заливка полигонов параллельными линиями (далее — «змейка»).

function rotatePoint(x, y, cos, sin) {
  return [x * cos + y * sin, -x * sin + y * cos];
}

/**
 * @param {Array<{outer:number[][], holes:number[][]}>} polygons
 * @param {number} interval мм между линиями
 * @param {number} angle градусы
 * @returns {Array<{x1:number,y1:number,x2:number,y2:number}>}
 */
export function fillPolygons(polygons, interval = 0.1, angle = 0) {
  const step = Math.max(0.02, Number(interval) || 0.1);
  const rad = (Number(angle) || 0) * (Math.PI / 180);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rings = [];
  let minY = Infinity;
  let maxY = -Infinity;

  for (const poly of polygons || []) {
    for (const ring of [poly.outer, ...(poly.holes || [])]) {
      if (!ring || ring.length < 3) continue;
      const rotated = ring.map(([x, y]) => rotatePoint(x, y, cos, sin));
      rings.push(rotated);
      for (const [, y] of rotated) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!rings.length || !Number.isFinite(minY)) return [];

  const result = [];
  let rowIndex = 0;
  for (let y = minY + step * 0.5; y <= maxY; y += step) {
    const xs = [];
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
          const t = (y - a[1]) / (b[1] - a[1]);
          xs.push(a[0] + t * (b[0] - a[0]));
        }
      }
    }
    if (xs.length < 2) {
      rowIndex++;
      continue;
    }
    xs.sort((a, b) => a - b);
    const rowSegments = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x1 = xs[i];
      const x2 = xs[i + 1];
      if (x2 - x1 > 0.02) rowSegments.push([x1, x2]);
    }
    if (rowIndex % 2 === 1) rowSegments.reverse();
    for (const [x1, x2] of rowSegments) {
      const a = rowIndex % 2 === 1 ? rotatePoint(x2, y, cos, -sin) : rotatePoint(x1, y, cos, -sin);
      const b = rowIndex % 2 === 1 ? rotatePoint(x1, y, cos, -sin) : rotatePoint(x2, y, cos, -sin);
      result.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
    }
    rowIndex++;
  }
  return result;
}

export function totalLength(segments) {
  let len = 0;
  for (const s of segments) len += Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  return len;
}
