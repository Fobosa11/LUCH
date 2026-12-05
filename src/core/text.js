// Текст в контуры. Шрифт Roboto (Apache 2.0), данные глифов — формат facetype.js.
import font from '../assets/font-data.js';
import { bboxOfSubs, cleanSubs, sub, translateSubs } from './geometry.js';

const glyphCache = new Map();

function parseGlyph(outline) {
  if (!outline) return [];
  if (glyphCache.has(outline)) return glyphCache.get(outline);
  const tokens = outline.trim().split(/\s+/);
  const subs = [];
  let pts = [];
  let cur = [0, 0];
  let start = [0, 0];

  const flush = () => {
    if (pts.length > 1) subs.push(sub(pts, true));
    pts = [];
  };

  const quad = (p0, c, p1, out) => {
    const len = Math.hypot(c[0] - p0[0], c[1] - p0[1]) + Math.hypot(p1[0] - c[0], p1[1] - c[1]);
    const steps = Math.max(2, Math.min(60, Math.ceil(len / 12)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      out.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]);
    }
  };

  const cubic = (p0, c1, c2, p1, out) => {
    const len =
      Math.hypot(c1[0] - p0[0], c1[1] - p0[1]) +
      Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) +
      Math.hypot(p1[0] - c2[0], p1[1] - c2[1]);
    const steps = Math.max(3, Math.min(80, Math.ceil(len / 12)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const x = u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p1[0];
      const y = u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p1[1];
      out.push([x, y]);
    }
  };

  for (let i = 0; i < tokens.length; ) {
    const cmd = tokens[i];
    if (cmd === 'm' || cmd === 'l') {
      const x = Number(tokens[i + 1]);
      const y = Number(tokens[i + 2]);
      i += 3;
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
      if (cmd === 'm') {
        flush();
        cur = [x, y];
        start = cur;
        pts.push(cur);
      } else {
        cur = [x, y];
        pts.push(cur);
      }
    } else if (cmd === 'q') {
      const cx = Number(tokens[i + 1]);
      const cy = Number(tokens[i + 2]);
      const x = Number(tokens[i + 3]);
      const y = Number(tokens[i + 4]);
      i += 5;
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) break;
      quad(cur, [cx, cy], [x, y], pts);
      cur = [x, y];
    } else if (cmd === 'b') {
      const c1 = [Number(tokens[i + 1]), Number(tokens[i + 2])];
      const c2 = [Number(tokens[i + 3]), Number(tokens[i + 4])];
      const p = [Number(tokens[i + 5]), Number(tokens[i + 6])];
      i += 7;
      if (!Number.isFinite(c1[0]) || !Number.isFinite(p[0])) break;
      cubic(cur, c1, c2, p, pts);
      cur = p;
    } else if (cmd === 'z') {
      i += 1;
    } else {
      i += 1;
    }
  }
  flush();
  const result = cleanSubs(subs);
  glyphCache.set(outline, result);
  return result;
}

const glyphs = font.glyphs;
const resolution = font.resolution || 2048;

export function fontList() {
  return [{ id: 'roboto', name: 'Roboto', family: font.familyName }];
}

export function textMetrics(text, size) {
  const scale = Math.max(0.1, size) / resolution;
  const lines = String(text ?? '').split('\n');
  let maxWidth = 0;
  for (const line of lines) {
    let width = 0;
    for (const ch of line) {
      const glyph = glyphs[ch] || glyphs['?'] || glyphs[' '];
      width += (glyph?.ha || 0) * scale;
    }
    maxWidth = Math.max(maxWidth, width);
  }
  return { width: maxWidth, height: lines.length * Math.max(0.1, size) * 1.25, lines: lines.length };
}

export function renderText(text, options = {}) {
  const size = Math.max(0.5, Number(options.size) || 10);
  const letterSpacing = Number(options.letterSpacing) || 0;
  const lineHeight = Math.max(0.8, Number(options.lineHeight) || 1.25);
  const align = options.align === 'center' || options.align === 'right' ? options.align : 'left';
  const scale = size / resolution;
  const lines = String(text ?? '').split('\n');
  const lineData = [];
  let maxWidth = 0;
  let y = 0;

  for (const line of lines) {
    const subs = [];
    let pen = 0;
    const chars = line.replace(/\t/g, '    ');
    for (const ch of chars) {
      const glyph = glyphs[ch] || glyphs['?'] || glyphs[' '];
      if (!glyph) continue;
      if (glyph.o) {
        for (const contour of parseGlyph(glyph.o)) {
          subs.push({
            closed: true,
            pts: contour.pts.map(([gx, gy]) => [pen + gx * scale, y + gy * scale]),
          });
        }
      }
      pen += (glyph.ha || 0) * scale + letterSpacing;
    }
    maxWidth = Math.max(maxWidth, pen);
    lineData.push({ subs, width: pen });
    y -= size * lineHeight;
  }

  const all = [];
  for (const line of lineData) {
    const dx = align === 'center' ? (maxWidth - line.width) / 2 : align === 'right' ? maxWidth - line.width : 0;
    for (const s of line.subs) all.push({ closed: true, pts: s.pts.map(([px, py]) => [px + dx, py]) });
  }

  let cleaned = cleanSubs(all);
  const b = bboxOfSubs(cleaned);
  if (!b) return { subs: [], width: 0, height: 0 };
  cleaned = translateSubs(cleaned, -b.minX, -b.minY);
  return { subs: cleaned, width: b.width, height: b.height };
}
