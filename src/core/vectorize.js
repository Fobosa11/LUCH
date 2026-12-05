export function traceBinaryCenterline(width, height, pixels, options = {}) {
  const threshold = Math.max(0, Math.min(255, Number(options.threshold) || 128));
  const spacing = Math.max(1, Number(options.spacing) || 2);
  const segments = [];
  for (let y = spacing / 2; y < height; y += spacing) {
    let runStart = null;
    for (let x = 0; x < width; x++) {
      const i = (Math.floor(y) * width + x) * 4;
      const gray = pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
      const dark = gray < threshold;
      if (dark && runStart === null) runStart = x;
      if (!dark && runStart !== null) {
        const cx = (runStart + x - 1) / 2;
        segments.push({ x1: cx, y1: y, x2: cx, y2: y });
        runStart = null;
      }
    }
    if (runStart !== null) segments.push({ x1: (runStart + width - 1) / 2, y1: y, x2: (runStart + width - 1) / 2, y2: y });
  }
  return segments;
}
