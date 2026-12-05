// Трассировка растра в векторные контуры (marching squares).
// Вход: RGBA-пиксели; выход: замкнутые контуры в координатах пикселей.
function grayAt(pixels, width, x, y) {
  const i = (y * width + x) * 4;
  if (pixels[i + 3] === 0) return 255;
  return pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
}

export function simplifyContour(points, epsilon = 0.8) {
  if (!Array.isArray(points) || points.length <= 2) return points;
  const sqEpsilon = epsilon * epsilon;
  const getSqDist = (p, a, b) => {
    let x = a[0];
    let y = a[1];
    let dx = b[0] - x;
    let dy = b[1] - y;
    if (dx !== 0 || dy !== 0) {
      const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
      if (t > 1) { x = b[0]; y = b[1]; }
      else if (t > 0) { x += dx * t; y += dy * t; }
    }
    dx = p[0] - x;
    dy = p[1] - y;
    return dx * dx + dy * dy;
  };
  const getSqSegDist = (p, a, b) => {
    let x = a[0];
    let y = a[1];
    let dx = b[0] - x;
    let dy = b[1] - y;
    if (dx !== 0 || dy !== 0) {
      const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
      if (t > 1) { x = b[0]; y = b[1]; }
      else if (t > 0) { x += dx * t; y += dy * t; }
    }
    dx = p[0] - x;
    dy = p[1] - y;
    return dx * dx + dy * dy;
  };
  const simplifyStep = (first, last, output) => {
    let maxSqDist = sqEpsilon;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const sqDist = getSqSegDist(points[i], points[first], points[last]);
      if (sqDist > maxSqDist) { index = i; maxSqDist = sqDist; }
    }
    if (index !== -1) {
      if (index - first > 1) simplifyStep(first, index, output);
      output.push(points[index]);
      if (last - index > 1) simplifyStep(index, last, output);
    }
  };
  const simplified = [points[0]];
  simplifyStep(0, points.length - 1, simplified);
  simplified.push(points[points.length - 1]);
  return simplified;
}

export function traceBinaryContours(width, height, pixels, options = {}) {
  const threshold = Math.max(0, Math.min(255, Number(options.threshold) || 128));
  const invert = Boolean(options.invert);
  const epsilon = Math.max(0.2, Number(options.simplify) || 0.8);
  const inside = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const dark = grayAt(pixels, width, x, y) < threshold;
    return invert ? !dark : dark;
  };

  const segments = [];
  const pointKey = (x, y) => `${x}:${y}`;
  const edgePoint = {
    T: (x, y) => [2 * x + 1, 2 * y],
    R: (x, y) => [2 * x + 2, 2 * y + 1],
    B: (x, y) => [2 * x + 1, 2 * y + 2],
    L: (x, y) => [2 * x, 2 * y + 1],
  };
  for (let y = -1; y < height; y++) {
    for (let x = -1; x < width; x++) {
      const tl = inside(x, y) ? 1 : 0;
      const tr = inside(x + 1, y) ? 2 : 0;
      const br = inside(x + 1, y + 1) ? 4 : 0;
      const bl = inside(x, y + 1) ? 8 : 0;
      const value = tl | tr | br | bl;
      if (value === 0 || value === 15) continue;
      const add = (a, b) => {
        const pa = edgePoint[a](x, y);
        const pb = edgePoint[b](x, y);
        segments.push({ a: pointKey(...pa), b: pointKey(...pb), pa, pb });
      };
      if ([1, 14].includes(value)) add('L', 'T');
      else if ([2, 13].includes(value)) add('T', 'R');
      else if ([3, 12].includes(value)) add('L', 'R');
      else if ([4, 11].includes(value)) add('R', 'B');
      else if ([6, 9].includes(value)) add('T', 'B');
      else if ([7, 8].includes(value)) add('L', 'B');
      else if (value === 5) { add('L', 'T'); add('R', 'B'); }
      else if (value === 10) { add('L', 'B'); add('T', 'R'); }
    }
  }
  if (!segments.length) return [];

  const byPoint = new Map();
  segments.forEach((segment, index) => {
    if (!byPoint.has(segment.a)) byPoint.set(segment.a, []);
    if (!byPoint.has(segment.b)) byPoint.set(segment.b, []);
    byPoint.get(segment.a).push(index);
    byPoint.get(segment.b).push(index);
  });
  const used = new Uint8Array(segments.length);
  const contours = [];
  for (let seed = 0; seed < segments.length; seed++) {
    if (used[seed]) continue;
    used[seed] = 1;
    const first = segments[seed];
    const points = [first.pa];
    let current = first.pb;
    points.push(current);
    let guard = 0;
    while (guard++ < segments.length + 4) {
      const optionsAtPoint = byPoint.get(pointKey(...current)) || [];
      const nextIndex = optionsAtPoint.find((index) => !used[index]);
      if (nextIndex == null) break;
      used[nextIndex] = 1;
      const next = segments[nextIndex];
      const isA = pointKey(...next.pa) === pointKey(...current);
      current = isA ? next.pb : next.pa;
      points.push(current);
      if (pointKey(...current) === pointKey(...first.pa)) break;
    }
    if (points.length < 4) continue;
    const pixelPoints = points.map(([x, y]) => [x / 2, y / 2]);
    if (pixelPoints.length > 1 && pixelPoints[0][0] === pixelPoints[pixelPoints.length - 1][0] && pixelPoints[0][1] === pixelPoints[pixelPoints.length - 1][1]) {
      pixelPoints.pop();
    }
    const simplified = simplifyContour(pixelPoints, epsilon);
    if (simplified.length >= 4) contours.push(simplified);
  }
  return contours;
}

// Совместимость: старый «центр линии» больше не нужен, возвращаем контуры.
export function traceBinaryCenterline(width, height, pixels, options = {}) {
  return traceBinaryContours(width, height, pixels, options);
}
