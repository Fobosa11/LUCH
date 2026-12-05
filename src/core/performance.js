export class SpatialIndex {
  constructor(cellSize = 10) {
    this.cellSize = Math.max(0.1, Number(cellSize) || 10);
    this.cells = new Map();
  }
  key(cx, cy) {
    return `${Math.floor(cx / this.cellSize)}:${Math.floor(cy / this.cellSize)}`;
  }
  add(item, bbox) {
    if (!bbox) return;
    const x0 = Math.floor(bbox.minX / this.cellSize);
    const y0 = Math.floor(bbox.minY / this.cellSize);
    const x1 = Math.floor(bbox.maxX / this.cellSize);
    const y1 = Math.floor(bbox.maxY / this.cellSize);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const key = `${x}:${y}`;
      if (!this.cells.has(key)) this.cells.set(key, []);
      this.cells.get(key).push(item);
    }
  }
  at(x, y) {
    const key = this.key(x, y);
    return this.cells.get(key) || [];
  }
  clear() {
    this.cells.clear();
  }
}

export function chunkGcode(lines, chunkSize = 500) {
  const source = Array.isArray(lines) ? lines : String(lines || '').split(/\r?\n/);
  const chunks = [];
  for (let i = 0; i < source.length; i += Math.max(1, chunkSize)) {
    chunks.push(source.slice(i, i + chunkSize));
  }
  return chunks;
}
