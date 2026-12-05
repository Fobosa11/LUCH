export function buildFocusMap(points, options = {}) {
  const size = Math.max(2, Math.round(Number(options.size) || 20));
  const baseZ = Number(options.baseZ) || 0;
  const map = [];
  for (const point of points || []) {
    const x = Number(point.x) || 0;
    const y = Number(point.y) || 0;
    const z = Number(point.z) || baseZ;
    map.push({ x, y, z });
  }
  return { size, baseZ, points: map };
}

export function interpolateFocusZ(map, x, y) {
  if (!map?.points?.length) return Number(map?.baseZ) || 0;
  let nearest = map.points[0];
  let distance = Infinity;
  for (const point of map.points) {
    const d = Math.hypot(point.x - x, point.y - y);
    if (d < distance) {
      distance = d;
      nearest = point;
    }
  }
  return Number(nearest.z) || 0;
}

// Билинейная карта по четырём углам стола: z00 (0,0), z10 (w,0), z11 (w,h), z01 (0,h).
export function focusZAt(settings, x, y, width, height) {
  const map = settings?.focusMap;
  if (!map?.enabled) return 0;
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const u = Math.max(0, Math.min(1, (Number(x) || 0) / w));
  const v = Math.max(0, Math.min(1, (Number(y) || 0) / h));
  const z00 = Number(map.z00) || 0;
  const z10 = Number(map.z10) || 0;
  const z11 = Number(map.z11) || 0;
  const z01 = Number(map.z01) || 0;
  return (1 - u) * (1 - v) * z00 + u * (1 - v) * z10 + u * v * z11 + (1 - u) * v * z01;
}

export function rotaryAxisValue(y, diameter, units = 'deg') {
  const d = Math.max(0.1, Number(diameter) || 10);
  return units === 'mm' ? Number(y) || 0 : ((Number(y) || 0) / (Math.PI * d)) * 360;
}

export function rotaryAxisGcode(angle, diameter, options = {}) {
  const safeAngle = Number(angle) || 0;
  const circumference = Math.PI * Math.max(0.1, Number(diameter) || 10);
  const mmPerDegree = circumference / 360;
  const feed = Math.max(1, Number(options.feed) || 300);
  return `G1 A${(safeAngle * mmPerDegree).toFixed(3)} F${Math.round(feed)}`;
}
