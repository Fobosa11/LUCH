// Планирование и сериализация G-code (GRBL, M3/M4).
import { groupRings, sub, transformSubs, bboxOfSubs } from './geometry.js';
import { fillPolygons } from './fill.js';
import { offsetSubs } from './offset.js';
import { createTabs } from './cutting.js';
import { focusZAt, rotaryAxisValue } from './zaxis.js';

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
    effectiveS: data.effectiveS ?? data.s ?? 0,
    actualSpeed: data.actualSpeed ?? data.speed ?? 0,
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

function motionTimeSeconds(distance, speedMmPerMin, accelerationMmPerSec2) {
  const dist = Math.max(0, Number(distance) || 0);
  const command = Math.max(0.1, Number(speedMmPerMin) || 1) / 60;
  const acceleration = Math.max(1, Number(accelerationMmPerSec2) || 500);
  if (dist <= 1e-9) return 0;
  const accelTime = command / acceleration;
  const accelDistance = 0.5 * command * accelTime;
  if (dist >= 2 * accelDistance) {
    return dist / command + accelTime;
  }
  return 2 * Math.sqrt(dist / acceleration);
}

function overscanLengthMm(speedMmPerMin, accelerationMmPerSec2, laserOffDelayMs) {
  const v = Math.max(0, Number(speedMmPerMin) || 0) / 60;
  const acceleration = Math.max(1, Number(accelerationMmPerSec2) || 500);
  const offDelay = Math.max(0, Number(laserOffDelayMs) || 0) / 1000;
  return (v * v) / (2 * acceleration) + v * offDelay;
}

function extendSegment(segment, distance) {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const length = Math.hypot(dx, dy);
  if (length <= 1e-9 || distance <= 0) return segment;
  const ux = dx / length;
  const uy = dy / length;
  return {
    x1: segment.x1 - ux * distance,
    y1: segment.y1 - uy * distance,
    x2: segment.x2 + ux * distance,
    y2: segment.y2 + uy * distance,
  };
}

export function applyKerfToClosedSubs(closedSubs, kerf) {
  if (!(Number(kerf) > 0) || !closedSubs.length) return closedSubs;
  const result = [];
  const polygons = groupRings(closedSubs);
  for (const polygon of polygons) {
    const outward = offsetSubs([{ closed: true, pts: polygon.outer }], kerf / 2, { join: 'round' });
    if (!outward.error) result.push(...outward.subs);
    else result.push({ closed: true, pts: polygon.outer });
    for (const hole of polygon.holes || []) {
      const inward = offsetSubs([{ closed: true, pts: hole }], -kerf / 2, { join: 'round' });
      if (!inward.error) result.push(...inward.subs);
      else result.push({ closed: true, pts: hole });
    }
  }
  return result;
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
    const distance = Math.hypot(x - cx, y - cy);
    const commandSpeed = Math.max(1, Number(layer.speed) || 1000);
    const acceleration = Math.max(1, Number(settings.acceleration) || 500);
    const elapsed = motionTimeSeconds(distance, commandSpeed, acceleration);
    const actualSpeed = elapsed > 0 ? (distance / elapsed) * 60 : commandSpeed;
    const ratio = actualSpeed / commandSpeed;
    let effectiveS = s;
    if (settings.powerCompensation !== false) {
      effectiveS = ratio >= 0.995
        ? s
        : Math.round(s * Math.max(0.3, Math.min(1, ratio)));
    }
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
        effectiveS,
        actualSpeed,
        layerId: layer.id,
        layerIndex,
        pass,
      }),
    );
    cx = x;
    cy = y;
  };

  // Режет контур, оставляя выключенный лазер на интервалах-перемычках.
  const cutClosedWithTabs = (pts, tabs, layer, layerIndex, s, pass) => {
    const ranges = (tabs || [])
      .map((tab) => [Math.max(0, tab.startDistance), Math.min(Infinity, tab.endDistance)])
      .filter(([a, b]) => b > a)
      .sort((a, b) => a[0] - b[0]);
    const inTab = (distance) => ranges.some(([a, b]) => distance >= a && distance <= b);
    let cursorDistance = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length <= 1e-9) continue;
      const start = cursorDistance;
      const end = cursorDistance + length;
      const cuts = [start, end];
      for (const [tabStart, tabEnd] of ranges) {
        if (tabStart > start && tabStart < end) cuts.push(tabStart);
        if (tabEnd > start && tabEnd < end) cuts.push(tabEnd);
      }
      const unique = [...new Set(cuts.map((value) => Number(value.toFixed(6))))].sort((x, y) => x - y);
      for (let k = 1; k < unique.length; k++) {
        const d0 = unique[k - 1];
        const d1 = unique[k];
        const t1 = (d1 - start) / length;
        const x = a[0] + (b[0] - a[0]) * t1;
        const y = a[1] + (b[1] - a[1]) * t1;
        if (inTab((d0 + d1) / 2)) travel(x, y);
        else cutTo(x, y, layer, layerIndex, s, pass);
      }
      cursorDistance = end;
    }
  };

  for (let layerIndex = 0; layerIndex < layers.length; layerIndex++) {
    const layer = layers[layerIndex];
    const layerObjects = (doc.objects || []).filter((o) => o.layerId === layer.id && !o.hidden);
    if (!layerObjects.length) continue;

    const passes = Math.max(1, Math.min(50, Math.round(Number(layer.passes) || 1)));
    const s = powerToS(layer.power, doc);

    for (let pass = 1; pass <= passes; pass++) {
      passCounter = pass;
      const passS = layer.powerRamp && passes > 1
        ? Math.round(s * (0.7 + 0.3 * (pass / passes)))
        : s;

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
          const closedForCut = layer.kerfMode !== 'none' && layer.kerfMode !== 'designer'
            ? applyKerfToClosedSubs(closed, layer.kerf)
            : closed;
          const polygons = groupRings(closedForCut);
          if (!polygons.length) warnings.push(`Слой «${layer.name}»: заливка требует замкнутых контуров`);
          const angle = Number(layer.angle) || 0;
          const interval = Math.max(0.02, Number(layer.interval) || 0.1);
          const segments = fillPolygons(polygons, interval, angle);
          const speed = Math.max(1, Number(layer.speed) || 1000);
          const overscan = Math.max(0, Number(layer.overscan) || 0);
          for (const rawSegment of segments) {
            const segment = overscan > 0 ? extendSegment(rawSegment, overscan) : rawSegment;
            travel(segment.x1, segment.y1);
            cutTo(segment.x2, segment.y2, layer, layerIndex, passS, pass);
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
              for (let i = 1; i < pts.length; i++) cutTo(pts[i][0], pts[i][1], layer, layerIndex, passS, pass);
            }
          }
        }
        // Открытые контуры на слое заливки всё равно гравируются линией.
        if (open.length) {
          const ordered = orderSubsForLayer(open, cx, cy);
          for (const subpath of ordered) {
            travel(subpath.pts[0][0], subpath.pts[0][1]);
            for (let i = 1; i < subpath.pts.length; i++) cutTo(subpath.pts[i][0], subpath.pts[i][1], layer, layerIndex, passS, pass);
          }
        }
      } else {
        const closedLineSubs = [];
        const openLineSubs = [];
        for (const obj of layerObjects) {
          if (obj.type === 'image') continue;
          const world = transformSubs(obj.subs, obj.m);
          for (const subpath of world) {
            if (subpath.closed) closedLineSubs.push(subpath);
            else openLineSubs.push(subpath);
          }
        }
        const kerfedClosed = layer.kerfMode !== 'none' && layer.kerfMode !== 'designer'
          ? applyKerfToClosedSubs(closedLineSubs, layer.kerf)
          : closedLineSubs;
        const lineSubs = [...kerfedClosed, ...openLineSubs];
        const ordered = orderSubsForLayer(lineSubs, cx, cy);
        for (const subpath of ordered) {
          const pts = subpath.closed ? subpath.pts.concat([[subpath.pts[0][0], subpath.pts[0][1]]]) : subpath.pts;
          travel(pts[0][0], pts[0][1]);
          if (subpath.closed && layer.tabsEnabled) {
            const tabs = createTabs(subpath, { count: layer.tabsCount, width: layer.tabsWidth });
            cutClosedWithTabs(pts, tabs, layer, layerIndex, passS, pass);
          } else {
            for (let i = 1; i < pts.length; i++) cutTo(pts[i][0], pts[i][1], layer, layerIndex, passS, pass);
          }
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
        const imageSpeed = Math.max(1, Number(layer.speed) || 1000);
        const edgeOverscan = Math.max(
          Number(layer.overscan) || 0,
          overscanLengthMm(imageSpeed, Number(settings.acceleration) || 500, Number(settings.laserOffDelay) || 0),
        );
        for (const move of job) {
          if (move.on) {
            let prepared = move;
            if (edgeOverscan > 0 && (move.edgeStart || move.edgeEnd)) {
              const dx = move.x1 - move.x0;
              const dy = move.y1 - move.y0;
              const length = Math.hypot(dx, dy);
              if (length > 1e-6) {
                const ux = dx / length;
                const uy = dy / length;
                prepared = {
                  ...move,
                  x0: move.edgeStart ? move.x0 - ux * edgeOverscan : move.x0,
                  y0: move.edgeStart ? move.y0 - uy * edgeOverscan : move.y0,
                  x1: move.edgeEnd ? move.x1 + ux * edgeOverscan : move.x1,
                  y1: move.edgeEnd ? move.y1 + uy * edgeOverscan : move.y1,
                };
              }
            }
            travel(prepared.x0, prepared.y0);
            const imageS = layer.powerRamp && passes > 1
              ? Math.round(prepared.s * (0.7 + 0.3 * (pass / passes)))
              : prepared.s;
            cutTo(prepared.x1, prepared.y1, layer, layerIndex, imageS, pass);
          }
        }
      }
    }
  }

  if (settings.returnToOrigin !== false) {
    travel(Number(settings.startX) || 0, Number(settings.startY) || 0);
  }

  if (settings.focusMap?.enabled) {
    for (const move of moves) {
      if (!move.on) continue;
      move.z = focusZAt(settings, (move.x0 + move.x1) / 2, (move.y0 + move.y1) / 2, doc.w, doc.h);
    }
  }
  applyCornerCompensation(moves, doc);

  const stats = computeStats(moves, doc);
  const thermal = buildThermalMap(moves, doc);
  if (thermal.warnings.length) warnings.push(...thermal.warnings);
  return { moves, stats, thermal, warnings };
}

function applyCornerCompensation(moves, doc) {
  if (!Array.isArray(moves) || moves.length < 3) return moves;
  const junctions = new Map();
  for (let i = 1; i < moves.length; i++) {
    const previous = moves[i - 1];
    const current = moves[i];
    if (!previous.on || !current.on || previous.layerId !== current.layerId || previous.pass !== current.pass) continue;
    if (Math.hypot(previous.x1 - current.x0, previous.y1 - current.y0) > 0.01) continue;
    const incoming = [previous.x1 - previous.x0, previous.y1 - previous.y0];
    const outgoing = [current.x1 - current.x0, current.y1 - current.y0];
    const incomingLength = Math.hypot(...incoming);
    const outgoingLength = Math.hypot(...outgoing);
    if (incomingLength < 1e-6 || outgoingLength < 1e-6) continue;
    const cosine = (incoming[0] * outgoing[0] + incoming[1] * outgoing[1]) / (incomingLength * outgoingLength);
    const angle = Math.acos(Math.max(-1, Math.min(1, cosine))) * (180 / Math.PI);
    if (angle >= 35) junctions.set(i, angle);
  }
  if (!junctions.size) return moves;

  const result = [];
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const layer = (doc.layers || []).find((entry) => entry.id === move.layerId);
    const cornerPercent = Math.max(0, Math.min(100, Number(layer?.cornerPower ?? 100)));
    const startCorner = junctions.has(i);
    const endCorner = junctions.has(i + 1);
    if (!move.on || !layer || cornerPercent >= 100 || (!startCorner && !endCorner)) {
      result.push(move);
      continue;
    }
    const length = Math.hypot(move.x1 - move.x0, move.y1 - move.y0);
    if (length < 0.01) {
      result.push(move);
      continue;
    }
    const cornerLength = Math.max(0.05, Math.min(Number(layer.cornerLength) || 0.6, length / 2));
    const factor = Math.max(0.01, cornerPercent / 100);
    const ux = (move.x1 - move.x0) / length;
    const uy = (move.y1 - move.y0) / length;
    const at = (distance) => ({ x: move.x0 + ux * distance, y: move.y0 + uy * distance });
    const boundaries = [0];
    if (startCorner) boundaries.push(Math.min(cornerLength, length));
    if (endCorner) boundaries.push(Math.max(length - cornerLength, 0));
    boundaries.push(length);
    const unique = [...new Set(boundaries.map((value) => Number(value.toFixed(6))))].sort((a, b) => a - b);
    for (let k = 1; k < unique.length; k++) {
      const from = unique[k - 1];
      const to = unique[k];
      if (to - from < 1e-6) continue;
      const middle = (from + to) / 2;
      const reduced = (startCorner && middle <= cornerLength) || (endCorner && middle >= length - cornerLength);
      const start = at(from);
      const end = at(to);
      result.push({
        ...move,
        x0: start.x,
        y0: start.y,
        x1: end.x,
        y1: end.y,
        effectiveS: reduced ? Math.max(1, Math.round((move.effectiveS ?? move.s) * factor)) : move.effectiveS,
      });
    }
  }
  moves.length = 0;
  moves.push(...result);
  return moves;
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
    const acceleration = Math.max(1, Number(doc?.settings?.acceleration) || 500);
    if (move.on) {
      cutLength += dist;
      cutCount++;
      cutSeconds += motionTimeSeconds(dist, move.speed, acceleration) + (Number(doc?.settings?.laserOnDelay) || 0) / 1000;
      const entry = byLayer.get(move.layerId) || { length: 0, seconds: 0, moves: 0, pass: 0 };
      entry.length += dist;
      entry.seconds += motionTimeSeconds(dist, move.speed, acceleration) + (Number(doc?.settings?.laserOnDelay) || 0) / 1000;
      entry.moves++;
      entry.pass = move.pass;
      byLayer.set(move.layerId, entry);
    } else {
      travelLength += dist;
      travelCount++;
      travelSeconds += motionTimeSeconds(dist, move.speed || 6000, acceleration);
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

export function buildThermalMap(moves, doc, options = {}) {
  const cellSize = Math.max(0.5, Number(options.cellSize) || 1);
  const grid = new Map();
  let maxDose = 0;
  let hotCount = 0;
  for (const move of moves || []) {
    if (!move.on) continue;
    const dx = move.x1 - move.x0;
    const dy = move.y1 - move.y0;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) continue;
    const steps = Math.max(1, Math.ceil(length / cellSize));
    const effectiveS = Number(move.effectiveS ?? move.s) || 0;
    const maxS = maxSValue(doc);
    const powerRatio = Math.max(0, Math.min(1, effectiveS / maxS));
    const speed = Math.max(1, Number(move.speed) || 1);
    const dose = powerRatio * Math.sqrt(length / Math.max(1, speed / 300));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = move.x0 + dx * t;
      const y = move.y0 + dy * t;
      const cx = Math.floor(x / cellSize);
      const cy = Math.floor(y / cellSize);
      const key = `${cx}:${cy}`;
      const next = (grid.get(key) || 0) + dose / steps;
      grid.set(key, next);
      if (next > maxDose) maxDose = next;
    }
  }
  for (const dose of grid.values()) if (dose > 0.72) hotCount++;
  const warnings = [];
  if (grid.size && hotCount / grid.size > 0.02) {
    warnings.push(`Тепловой профиль: возможен перегрев в ${hotCount} областях — проверьте тёмные и перекрытые участки`);
  }
  return { cellSize, grid, maxDose, hotCount, warnings };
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
  let lastPass = null;
  let zOffset = 0;
  let lastZ = null;
  const rotary = settings.rotary?.enabled ? settings.rotary : null;
  const focus = settings.focusMap?.enabled ? settings.focusMap : null;
  const rotaryPart = (y) => rotary
    ? `A${fmtNumber(rotaryAxisValue(y, rotary.diameter, rotary.units))}`
    : `Y${fmtNumber(y)}`;

  const resetZ = () => {
    if (zOffset > 0) {
      lines.push('G91');
      lines.push(`G0 Z-${fmtNumber(zOffset, 3)}`);
      lines.push('G90');
      zOffset = 0;
    }
  };

  for (const move of plan.moves) {
    if (move.on) {
      if (move.layerId !== lastLayer) {
        resetZ();
        const layer = (doc.layers || []).find((l) => l.id === move.layerId);
        if (layer) lines.push(`; ${layer.name}`);
        lastLayer = move.layerId;
      }
      if (move.pass !== lastPass) {
        if (lastPass !== null && move.pass > 1) {
          if (laserOn) {
            lines.push('M5');
            laserOn = false;
            lastS = 0;
          }
          const layer = (doc.layers || []).find((l) => l.id === move.layerId);
          if (layer?.zStep > 0) {
            lines.push('G91');
            lines.push(`G0 Z${fmtNumber(layer.zStep, 3)}`);
            lines.push('G90');
            zOffset += Number(layer.zStep) || 0;
          }
          if (layer?.passPause > 0) lines.push(`G4 P${fmtNumber(layer.passPause, 3)} ; пауза между проходами`);
        }
        lastPass = move.pass;
      }
      if (laserMode === 'M3' && !laserOn) {
        lines.push(`M3 S${move.effectiveS ?? move.s}`);
        laserOn = true;
        lastS = move.effectiveS ?? move.s;
      } else if (laserMode === 'M3' && laserOn) {
        const effectiveS = move.effectiveS ?? move.s;
        if (effectiveS !== lastS) {
          lines.push(`M3 S${effectiveS}`);
          lastS = effectiveS;
        }
      }
      const feed = Math.max(1, Math.round(move.speed));
      const parts = [`G1 X${fmtNumber(move.x1)} ${rotaryPart(move.y1)}`];
      if (focus && move.z != null && (lastZ == null || Math.abs(move.z - lastZ) > 1e-4)) {
        parts.push(`Z${fmtNumber(move.z, 3)}`);
        lastZ = move.z;
      }
      const effectiveS = move.effectiveS ?? move.s;
      if (laserMode === 'M4' && effectiveS !== lastS) parts.push(`S${effectiveS}`);
      if (feed !== lastFeed) parts.push(`F${feed}`);
      lines.push(parts.join(' '));
      if (laserMode === 'M4') lastS = effectiveS;
      lastFeed = feed;
    } else {
      if (laserMode === 'M3' && laserOn) {
        lines.push('M5');
        laserOn = false;
        lastS = 0;
      }
      const feed = Math.max(1, Math.round(move.speed || settings.rapid || 6000));
      const parts = [`G0 X${fmtNumber(move.x1)} ${rotaryPart(move.y1)}`];
      if (feed !== lastFeed && settings.emitRapidFeed !== false) parts.push(`F${feed}`);
      lines.push(parts.join(' '));
      lastFeed = feed;
      if (laserMode === 'M4') lastS = 0;
    }
  }

  resetZ();
  lines.push('M5 ; лазер выключен');
  if (settings.returnToOrigin !== false) {
    lines.push(`G0 X${fmtNumber(Number(settings.startX) || 0)} ${rotaryPart(Number(settings.startY) || 0)}`);
  }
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
