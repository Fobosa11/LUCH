// Импорт HPGL/PLT (плоттерные команды). По умолчанию 1 единица = 0.025 мм.
import { cleanSubs, sub, bboxOfSubs } from './geometry.js';

const PEN_COLORS = ['#000000', '#FF0000', '#00B050', '#FFD24D', '#4DA3FF', '#C77DFF', '#5AD1FF', '#FF8A3D'];

function numberList(text) {
  return String(text)
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value));
}

export function importHpgl(text, options = {}) {
  const unit = options.unit ?? 0.025;
  const warnings = [];
  const commands = String(text).match(/[A-Za-z]{2}[^;]*;?/g) || [];
  let pen = 1;
  let absolute = true;
  let current = [0, 0];
  let start = [0, 0];
  let pts = [];
  const items = [];
  const byPen = new Map();

  const flush = () => {
    const cleaned = cleanSubs([sub(pts, false)])[0];
    if (cleaned && pts.length > 1) {
      if (!byPen.has(pen)) byPen.set(pen, { color: PEN_COLORS[(pen - 1) % PEN_COLORS.length], subs: [] });
      byPen.get(pen).subs.push(cleaned);
    }
    pts = [];
  };

  const moveTo = (x, y) => {
    flush();
    current = [x, y];
    start = current;
  };
  const lineTo = (x, y) => {
    if (!pts.length) pts.push([current[0], current[1]]);
    current = [x, y];
    pts.push([current[0], current[1]]);
  };

  for (const raw of commands) {
    const match = raw.match(/^([A-Za-z]{2})([^;]*)/);
    if (!match) continue;
    const cmd = match[1].toUpperCase();
    const args = numberList(match[2]);
    if (cmd === 'IN') {
      flush();
      current = [0, 0];
    } else if (cmd === 'SP') {
      flush();
      pen = Math.max(1, Math.round(args[0] || 1));
    } else if (cmd === 'PA') {
      absolute = true;
      for (let i = 0; i + 1 < args.length; i += 2) moveTo(args[i], args[i + 1]);
    } else if (cmd === 'PR') {
      absolute = false;
      for (let i = 0; i + 1 < args.length; i += 2) {
        const x = absolute ? args[i] : current[0] + args[i];
        const y = absolute ? args[i + 1] : current[1] + args[i + 1];
        moveTo(x, y);
      }
    } else if (cmd === 'PU') {
      for (let i = 0; i + 1 < args.length; i += 2) {
        const x = absolute ? args[i] : current[0] + args[i];
        const y = absolute ? args[i + 1] : current[1] + args[i + 1];
        moveTo(x, y);
      }
      if (args.length === 0) flush();
    } else if (cmd === 'PD') {
      if (!pts.length) pts.push([current[0], current[1]]);
      for (let i = 0; i + 1 < args.length; i += 2) {
        const x = absolute ? args[i] : current[0] + args[i];
        const y = absolute ? args[i + 1] : current[1] + args[i + 1];
        lineTo(x, y);
      }
      if (args.length === 0) flush();
    } else if (cmd === 'CI') {
      const radius = args[0] || 0;
      if (radius > 0) {
        const circle = [];
        const steps = Math.max(24, Math.min(256, Math.ceil(radius * 2)));
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          circle.push([current[0] + Math.cos(a) * radius, current[1] + Math.sin(a) * radius]);
        }
        if (!byPen.has(pen)) byPen.set(pen, { color: PEN_COLORS[(pen - 1) % PEN_COLORS.length], subs: [] });
        byPen.get(pen).subs.push({ closed: true, pts: circle });
      }
      flush();
    } else if (cmd === 'EA' || cmd === 'ER') {
      const x = absolute ? args[0] : current[0] + args[0];
      const y = absolute ? args[1] : current[1] + args[1];
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (!byPen.has(pen)) byPen.set(pen, { color: PEN_COLORS[(pen - 1) % PEN_COLORS.length], subs: [] });
        byPen.get(pen).subs.push({
          closed: true,
          pts: [[current[0], current[1]], [x, current[1]], [x, y], [current[0], y]],
        });
      }
      flush();
    } else if (cmd === 'AA' || cmd === 'AR') {
      warnings.push('Дуга HPGL импортирована как отрезок');
    } else if (cmd === 'SC') {
      warnings.push('Масштаб HPGL (SC) не применяется — проверьте размер');
    }
  }
  flush();

  for (const [penNumber, entry] of byPen) {
    const subs = entry.subs.map((subpath) => ({
      closed: subpath.closed,
      pts: subpath.pts.map(([x, y]) => [x * unit, y * unit]),
    }));
    const cleaned = cleanSubs(subs);
    if (!cleaned.length) continue;
    items.push({
      color: entry.color,
      layerColor: entry.color,
      layerName: `Перо ${penNumber}`,
      layerKey: `pen:${penNumber}`,
      name: `HPGL · перо ${penNumber}`,
      subs: cleaned,
    });
  }

  const bbox = bboxOfSubs(items.flatMap((item) => item.subs));
  if (!bbox) warnings.push('В HPGL не найдено линий');
  return {
    items,
    groups: items.map((item) => ({ color: item.color, name: item.layerName, subs: item.subs })),
    width: bbox?.width || 0,
    height: bbox?.height || 0,
    bbox,
    warnings,
  };
}
