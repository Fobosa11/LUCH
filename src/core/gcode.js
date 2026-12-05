// Планирование и сериализация G-code (GRBL, M3/M4).
import { groupRings, sub, transformSubs, bboxOfSubs } from './geometry.js';
import { fillPolygons } from './fill.js';

export function fmtNumber(value, digits = 2) {
  const rounded = Number(value.toFixed(digits));
  return Number.isFinite(rounded) ? String(rounded) : '0';
}

export function maxSValue(doc) {
  return Math.max(1, Number(doc?.settings?.maxS) || 1000);
}

export function powerToS(power, doc) {
  const clamped = Math.max(0, Math.min(100, Number(power) || 0));
  return Math.round((clamped / 100) * maxSValue(doc));
}

function makeMove(data) {
  return {
    x0: data.x0,
    y0: data.y0,
    x1: data.x1,
    y1: data.y1,
    on: Boolean(data.on),
    speed: data.speed,
    power: data.power,
    s: data.s || 0,
    layerIndex: data.layerIndex ?? 0,
    layerId: data.layerId ?? null,
    pass: data.pass || 1,
    kind: data.on ? 'cut' : 'travel',
  };
}

function nearestPointIndex(points, x, y, closed) {
  let best = 0;
  let bestDist = Infinity;
  const count = points.length;
  for (let i = 0; i < count; i++) {
    const d = Math.hypot(points[i][0] - x, points[i][1] - y);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  if (closed && best !== 0) {
    return points.slice(best).concat(points.slice(0, best));
  }
  return points;
}

function orderSubsForLayer(subs, startX, startY) {
  const remaining = subs.map((s) => ({ closed: s.closed, pts: s.pts.map((p) => [p[0], p[1]]) }));
  const ordered = [];
  let cx = startX;
  let cy = startY;
  while (remaining.length) {
    let bestIndex = 0;
    let bestReverse = false;
    let bestPts = null;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const s = remaining[i];
      const oriented = s.closed ? nearestPointIndex(s.pts, cx, cy, true) : s.pts;
      const start = oriented[0];
      const dStart = Math.hypot(start[0] - cx, start[1] - cy);
      const end = oriented[oriented.length - 1];
      const dEnd = s.closed ? dStart : Math.hypot(end[0] - cx, end[1] - cy);
      if (dStart <= dEnd && dStart < bestDist) {
        bestDist = dStart;
        bestIndex = i;
        bestReverse = false;
        bestPts = oriented;
      } else if (!s.closed && dEnd < bestDist) {
        bestDist = dEnd;
        bestIndex = i;
        bestReverse = true;
        bestPts = [...oriented].reverse();
      }
    }
    const chosen = remaining.splice(bestIndex, 1)[0];
    const pts = bestPts || chosen.pts;
    ordered.push({ closed: chosen.closed, pts });
    cx = pts[pts.length - 1][0];
    cy = pts[pts.length - 1][1];
  }
  return ordered;
}

export function buildPlan(doc, options = {}) {
  const settings = doc.settings || {};
  const moves = [];
  const warnings = [...(options.warnings || [])];
  const imageMoves = options.imageMoves || new Map();
  const layers = (doc.layers || []).filter((layer) => layer.visible !== false && layer.output !== false);
  let cx = Number(settings.startX) || 0;
  let cy = Number(settings.startY) || 0;
  let passCounter = 0;

  const travel = (x, y) => {
    if (Math.abs(x - cx) < 0.002 && Math.abs(y - cy) < 0.002) return;
    moves.push(
      makeMove({
        x0: cx,
        y0: cy,
        x1: x,
        y1: y,
        on: false,
        speed: Number(settings.rapid) || 6000,
        power: 0,
        s: 0,
        layerId: null,
        layerIndex: -1,
        pass: passCounter,
      }),
    );
    cx = x;
    cy = y;
  };

  const cutTo = (x, y, layer, layerIndex, s, pass) => {
    moves.push(
      makeMove({
        x0: cx,
        y0: cy,
        x1: x,
        y1: y,
        on: true,
        speed: Math.max(1, Number(layer.speed) || 1000),
        power: Number(layer.power) || 0,
        s,
        layerId: layer.id,
        layerIndex,
        pass,
      }),
    );
    cx = x;
    cy = y;
  };

  for (let layerIndex = 0; layerIndex < layers.length; layerIndex++) {
    const layer = layers[layerIndex];
    const layerObjects = (doc.objects || []).filter((o) => o.layerId === layer.id && !o.hidden);
    if (!layerObjects.length) continue;

    const passes = Math.max(1, Math.min(50, Math.round(Number(layer.passes) || 1)));
    const s = powerToS(layer.power, doc);

    for (let pass = 1; pass <= passes; pass++) {
      passCounter = pass;

      if (layer.mode === 'fill') {
        const closed = [];
        const open = [];
        for (const obj of layerObjects) {
          if (obj.type === 'image') continue;
          const world = transformSubs(obj.subs, obj.m);
          for (const subpath of world) {
            if (subpath.closed) closed.push(subpath);
            else open.push(subpath);
          }
        }
        if (closed.length) {
          const polygons = groupRings(closed);
          if (!polygons.length) warnings.push(`Слой «${layer.name}»: заливка требует замкнутых контуров`);
          const angle = Number(layer.angle) || 0;
          const interval = Math.max(0.02, Number(layer.interval) || 0.1);
          const segments = fillPolygons(polygons, interval, angle);
          for (const segment of segments) {
            travel(segment.x1, segment.y1);
            cutTo(segment.x2, segment.y2, layer, layerIndex, s, pass);
          }
          if (layer.outline) {
            const ordered = orderSubsForLayer(
              closed.map((subpath) => ({ closed: true, pts: subpath.pts })),
              cx,
              cy,
            );
            for (const subpath of ordered) {
              const pts = subpath.pts.concat([[subpath.pts[0][0], subpath.pts[0][1]]]);
              travel(pts[0][0], pts[0][1]);
              for (let i = 1; i < pts.length; i++) cutTo(pts[i][0], pts[i][1], layer, layerIndex, s, pass);
            }
          }
        }
        // Открытые контуры на слое заливки всё равно гравируются линией.
        if (open.length) {
          const ordered = orderSubsForLayer(open, cx, cy);
          for (const subpath of ordered) {
            travel(subpath.pts[0][0], subpath.pts[0][1]);
            for (let i = 1; i < subpath.pts.length; i++) cutTo(subpath.pts[i][0], subpath.pts[i][1], layer, layerIndex, s, pass);
          }
        }
      } else {
        const lineSubs = [];
        for (const obj of layerObjects) {
          if (obj.type === 'image') continue;
          const world = transformSubs(obj.subs, obj.m);
          for (const subpath of world) lineSubs.push(subpath);
        }
        const ordered = orderSubsForLayer(lineSubs, cx, cy);
        for (const subpath of ordered) {
          const pts = subpath.closed ? subpath.pts.concat([[subpath.pts[0][0], subpath.pts[0][1]]]) : subpath.pts;
          travel(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) cutTo(pts[i][0], pts[i][1], layer, layerIndex, s, pass);
        }
      }
    }

    for (const obj of layerObjects) {
      if (obj.type !== 'image') continue;
      const job = imageMoves.get(obj.id);
      if (!job) {
        warnings.push(`Изображение «${obj.name || obj.id}» не подготовлено к выводу`);
        continue;
      }
      for (let pass = 1; pass <= passes; pass++) {
        for (const move of job) {
          if (move.on) {
            travel(move.x0, move.y0);
            cutTo(move.x1, move.y1, layer, layerIndex, move.s, pass);
          }
        }
      }
    }
  }

  if (settings.returnToOrigin !== false) {
    travel(Number(settings.startX) || 0, Number(settings.startY) || 0);
  }

  const stats = computeStats(moves, doc);
  return { moves, stats, warnings };
}

export function computeStats(moves, doc) {
  let cutLength = 0;
  let travelLength = 0;
  let cutCount = 0;
  let travelCount = 0;
  let cutSeconds = 0;
  let travelSeconds = 0;
  const byLayer = new Map();

  for (const move of moves) {
    const dx = move.x1 - move.x0;
    const dy = move.y1 - move.y0;
    const dist = Math.hypot(dx, dy);
    if (move.on) {
      cutLength += dist;
      cutCount++;
      cutSeconds += (dist / Math.max(1, move.speed)) * 60 + 0.02;
      const entry = byLayer.get(move.layerId) || { length: 0, seconds: 0, moves: 0, pass: 0 };
      entry.length += dist;
      entry.seconds += (dist / Math.max(1, move.speed)) * 60 + 0.02;
      entry.moves++;
      entry.pass = move.pass;
      byLayer.set(move.layerId, entry);
    } else {
      travelLength += dist;
      travelCount++;
      travelSeconds += (dist / Math.max(1, move.speed || 6000)) * 60 + 0.008;
    }
  }
  return {
    cutLength,
    travelLength,
    cutCount,
    travelCount,
    totalLength: cutLength + travelLength,
    seconds: cutSeconds + travelSeconds,
    byLayer,
  };
}

export function formatTime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} ч ${String(m).padStart(2, '0')} мин`;
  if (m > 0) return `${m} мин ${String(s).padStart(2, '0')} с`;
  return `${s} с`;
}

export function serializePlan(plan, doc, options = {}) {
  const settings = doc.settings || {};
  const laserMode = settings.laserMode === 'M3' ? 'M3' : 'M4';
  const lines = [];
  const date = new Date().toLocaleString('ru-RU');
  lines.push('; LUCH Studio — программа для лазерного станка');
  lines.push(`; Проект: ${(doc.name || 'Без названия').replace(/[\r\n]/g, ' ')}`);
  lines.push(`; Стол: ${fmtNumber(doc.w)} × ${fmtNumber(doc.h)} мм`);
  lines.push(`; Дата: ${date}`);
  lines.push(`; Оценка времени: ${formatTime(plan.stats.seconds)}`);
  lines.push(`; Режим лазера: ${laserMode}, S0..S${maxSValue(doc)}`);
  for (const layer of doc.layers || []) {
    if (layer.visible === false || layer.output === false) continue;
    lines.push(
      `; Слой ${layer.name}: ${layer.mode === 'fill' ? 'заливка' : 'линия'}, ${layer.power}%, ${layer.speed} мм/мин, проходов ${layer.passes || 1}`,
    );
  }
  lines.push('');
  lines.push('G21 ; миллиметры');
  lines.push('G90 ; абсолютные координаты');
  lines.push('G17 ; плоскость XY');
  if (laserMode === 'M4') lines.push('M4 S0 ; динамическая мощность лазера');
  else lines.push('M5 ; лазер выключен');

  let lastFeed = null;
  let laserOn = false;
  let lastS = 0;
  let lastLayer = null;

  for (const move of plan.moves) {
    if (move.on) {
      if (move.layerId !== lastLayer) {
        const layer = (doc.layers || []).find((l) => l.id === move.layerId);
        if (layer) lines.push(`; ${layer.name}`);
        lastLayer = move.layerId;
      }
      if (laserMode === 'M3' && !laserOn) {
        lines.push(`M3 S${move.s}`);
        laserOn = true;
        lastS = move.s;
      }
      const feed = Math.max(1, Math.round(move.speed));
      const parts = [`G1 X${fmtNumber(move.x1)} Y${fmtNumber(move.y1)}`];
      if (laserMode === 'M4' && move.s !== lastS) parts.push(`S${move.s}`);
      if (feed !== lastFeed) parts.push(`F${feed}`);
      lines.push(parts.join(' '));
      if (laserMode === 'M4') lastS = move.s;
      lastFeed = feed;
    } else {
      if (laserMode === 'M3' && laserOn) {
        lines.push('M5');
        laserOn = false;
        lastS = 0;
      }
      const feed = Math.max(1, Math.round(move.speed || settings.rapid || 6000));
      const parts = [`G0 X${fmtNumber(move.x1)} Y${fmtNumber(move.y1)}`];
      if (feed !== lastFeed && settings.emitRapidFeed !== false) parts.push(`F${feed}`);
      lines.push(parts.join(' '));
      lastFeed = feed;
      if (laserMode === 'M4') lastS = 0;
    }
  }

  lines.push('M5 ; лазер выключен');
  if (settings.returnToOrigin !== false) lines.push(`G0 X${fmtNumber(Number(settings.startX) || 0)} Y${fmtNumber(Number(settings.startY) || 0)}`);
  lines.push('; Конец программы');
  return lines.join('\n') + '\n';
}

export function planBBox(plan) {
  const subs = [];
  for (const move of plan.moves) {
    if (!move.on) continue;
    subs.push(sub([[move.x0, move.y0], [move.x1, move.y1]], false));
  }
  return bboxOfSubs(subs);
}
