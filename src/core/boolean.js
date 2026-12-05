// Булевы операции над контурами через polygon-clipping.
import polygonClipping from 'polygon-clipping';
import { groupRings } from './geometry.js';
import { transformSubs } from './geometry.js';

function closeRing(ring) {
  if (!ring.length) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) return [...ring, [first[0], first[1]]];
  return ring;
}

export function objectToMultiPolygon(object) {
  if (!object || object.type === 'image' || !object.subs?.length) return null;
  const world = transformSubs(object.subs, object.m);
  const polys = groupRings(world);
  if (!polys.length) return null;
  return polys.map((poly) => [closeRing(poly.outer), ...(poly.holes || []).map(closeRing)]);
}

export function multiPolygonToSubs(multi) {
  const subs = [];
  for (const polygon of multi || []) {
    for (let i = 0; i < polygon.length; i++) {
      const ring = polygon[i];
      if (!ring || ring.length < 3) continue;
      const pts = ring.map(([x, y]) => [x, y]);
      if (pts.length > 1) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9) pts.pop();
      }
      if (pts.length >= 3) subs.push({ closed: true, pts });
    }
  }
  return subs;
}

export function booleanObjects(objects, operation) {
  const usable = objects.filter((o) => o.type !== 'image' && o.subs?.length);
  if (usable.length < 2) return { error: 'Нужно выделить минимум два векторных объекта' };

  const geometries = usable.map(objectToMultiPolygon).filter(Boolean);
  if (geometries.length < 2) return { error: 'Не удалось построить замкнутые контуры' };

  let result;
  try {
    if (operation === 'union') result = polygonClipping.union(geometries[0], ...geometries.slice(1));
    else if (operation === 'difference') result = polygonClipping.difference(geometries[0], ...geometries.slice(1));
    else if (operation === 'intersection') result = polygonClipping.intersection(geometries[0], ...geometries.slice(1));
    else if (operation === 'xor') result = polygonClipping.xor(geometries[0], ...geometries.slice(1));
    else return { error: 'Неизвестная операция' };
  } catch (error) {
    return { error: `Не удалось выполнить операцию: ${error.message}` };
  }

  const subs = multiPolygonToSubs(result);
  if (!subs.length) return { error: 'Результат операции пуст' };
  return { subs, layerId: usable[0].layerId, name: usable[0].name };
}
