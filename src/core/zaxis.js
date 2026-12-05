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

export function rotaryAxisGcode(angle, diameter, options = {}) {
  const safeAngle = Number(angle) || 0;
  const circumference = Math.PI * Math.max(0.1, Number(diameter) || 10);
  const mmPerDegree = circumference / 360;
  const feed = Math.max(1, Number(options.feed) || 300);
  return `G1 A${(safeAngle * mmPerDegree).toFixed(3)} F${Math.round(feed)}`;
}
