// Растровая гравировка: изображение → штрихи G-code.
// Профили: оттенки серого, порог, Jarvis, Stucki, Atkinson, Floyd–Steinberg,
// Sierra, Burkes, Smart, Halftone, Newsprint, Sketch.
import { apply } from './matrix.js';
import { looksLikeTiff, tiffToDataUrl, tiffBytesFromBase64 } from './tiff.js';

const imageCache = new Map();
const rasterCache = new Map();

export const IMAGE_PROFILES = [
  { id: 'grayscale', name: 'Оттенки серого', hint: 'Мощность меняется по яркости пикселя' },
  { id: 'threshold', name: 'Порог (ч/б)', hint: 'Только чёрное или белое, без полутонов' },
  { id: 'jarvis', name: 'Jarvis', hint: 'Мягкий дизеринг, хорош для фото' },
  { id: 'stucki', name: 'Stucki', hint: 'Контрастнее Jarvis, меньше шума' },
  { id: 'atkinson', name: 'Atkinson', hint: 'Светлее, подходит для логотипов' },
  { id: 'floyd', name: 'Floyd–Steinberg', hint: 'Классический быстрый дизеринг' },
  { id: 'sierra', name: 'Sierra', hint: 'Плавные переходы, чуть больше точек' },
  { id: 'burkes', name: 'Burkes', hint: 'Чистые полутона на светлых материалах' },
  { id: 'smart', name: 'Smart', hint: 'Адаптивный: сохраняет детали и края' },
  { id: 'halftone', name: 'Halftone', hint: 'Растровые точки, как в полиграфии' },
  { id: 'newsprint', name: 'Newsprint', hint: 'Газетные точки под углом 45°' },
  { id: 'sketch', name: 'Sketch', hint: 'Контуры и края, эффект карандаша' },
];

export function profileInfo(id) {
  return IMAGE_PROFILES.find((profile) => profile.id === id) || IMAGE_PROFILES[0];
}

export function loadImage(src) {
  if (imageCache.has(src)) return imageCache.get(src);
  const promise = new Promise((resolve, reject) => {
    let source = src;
    try {
      if (typeof src === 'string' && /^data:(image\/tiff|image\/x-tiff|application\/octet-stream)/i.test(src)) {
        const bytes = tiffBytesFromBase64(src);
        if (looksLikeTiff(bytes)) source = tiffToDataUrl(bytes);
      }
    } catch (error) {
      reject(new Error(`TIFF: ${error.message}`));
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось открыть изображение'));
    img.src = source;
  });
  imageCache.set(src, promise);
  return promise;
}

const KERNELS = {
  floyd: [
    [1, 0, 7 / 16],
    [-1, 1, 3 / 16],
    [0, 1, 5 / 16],
    [1, 1, 1 / 16],
  ],
  jarvis: [
    [1, 0, 7 / 48], [2, 0, 5 / 48],
    [-2, 1, 3 / 48], [-1, 1, 5 / 48], [0, 1, 7 / 48], [1, 1, 5 / 48], [2, 1, 3 / 48],
    [-2, 2, 1 / 48], [-1, 2, 3 / 48], [0, 2, 5 / 48], [1, 2, 3 / 48], [2, 2, 1 / 48],
  ],
  stucki: [
    [1, 0, 8 / 42], [2, 0, 4 / 42],
    [-2, 1, 2 / 42], [-1, 1, 4 / 42], [0, 1, 8 / 42], [1, 1, 4 / 42], [2, 1, 2 / 42],
    [-2, 2, 1 / 42], [-1, 2, 2 / 42], [0, 2, 4 / 42], [1, 2, 2 / 42], [2, 2, 1 / 42],
  ],
  atkinson: [
    [1, 0, 1 / 8], [2, 0, 1 / 8],
    [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8],
    [0, 2, 1 / 8],
  ],
  sierra: [
    [1, 0, 5 / 32], [2, 0, 3 / 32],
    [-2, 1, 2 / 32], [-1, 1, 3 / 32], [0, 1, 4 / 32], [1, 1, 3 / 32], [2, 1, 2 / 32],
    [-1, 2, 1 / 32], [0, 2, 1 / 32], [1, 2, 1 / 32],
  ],
  burkes: [
    [1, 0, 8 / 32], [2, 0, 4 / 32],
    [-2, 1, 2 / 32], [-1, 1, 4 / 32], [0, 1, 8 / 32], [1, 1, 4 / 32], [2, 1, 2 / 32],
  ],
};

const BAYER8 = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
];

function clampByte(value) {
  return Math.max(0, Math.min(255, value));
}

function applyTone(gray, object) {
  const brightness = Number(object.imgBrightness) || 0;
  const contrast = Math.max(-90, Math.min(90, Number(object.imgContrast) || 0));
  const gamma = Math.max(0.2, Math.min(3, Number(object.imgGamma) || 1));
  const factor = (100 + contrast) / 100;
  for (let i = 0; i < gray.length; i++) {
    let value = gray[i];
    if (object.invert) value = 255 - value;
    value = (value - 128) * factor + 128 + brightness;
    if (gamma !== 1) value = 255 * Math.pow(clampByte(value) / 255, gamma);
    gray[i] = clampByte(value);
  }
}

function integralBoxBlur(gray, width, height, radius) {
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += gray[y * width + x];
      integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1] + rowSum;
    }
  }
  const result = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const sum = integral[(y1 + 1) * (width + 1) + x1 + 1] - integral[y0 * (width + 1) + x1 + 1] - integral[(y1 + 1) * (width + 1) + x0] + integral[y0 * (width + 1) + x0];
      result[y * width + x] = sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
    }
  }
  return result;
}

function errorDiffusion(gray, width, height, kernel, threshold, adaptive = null) {
  const burn = new Uint8Array(width * height);
  const buffer = Float32Array.from(gray);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const value = buffer[index];
      const limit = adaptive ? adaptive[index] : threshold;
      const isBlack = value < limit;
      burn[index] = isBlack ? 1 : 0;
      const error = value - (isBlack ? 0 : 255);
      if (error === 0) continue;
      for (const [dx, dy, weight] of kernel) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny >= height) continue;
        buffer[ny * width + nx] += error * weight;
      }
    }
  }
  return burn;
}

function orderedDither(gray, width, height, cellSize, angle, sketch = false) {
  const burn = new Uint8Array(width * height);
  const rad = ((Number(angle) || 45) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cell = Math.max(1, cellSize);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const rx = x * cos + y * sin;
      const ry = -x * sin + y * cos;
      const cx = Math.floor(rx / cell);
      const cy = Math.floor(ry / cell);
      const matrix = BAYER8[((cy % 8) + 8) % 8][((cx % 8) + 8) % 8] / 64;
      if (gray[index] / 255 < matrix * 0.92 + 0.04) burn[index] = 1;
      else if (sketch) {
        // Контурный режим: добавляем края к точкам.
        const gx = x > 0 && x < width - 1 ? gray[index + 1] - gray[index - 1] : 0;
        const gy = y > 0 && y < height - 1 ? gray[index + width] - gray[index - width] : 0;
        if (Math.hypot(gx, gy) > 55) burn[index] = 1;
      }
    }
  }
  return burn;
}

function smartBurn(gray, width, height) {
  const local = integralBoxBlur(gray, width, height, 3);
  const adaptive = new Float32Array(width * height);
  for (let i = 0; i < adaptive.length; i++) {
    adaptive[i] = Math.max(25, Math.min(235, local[i] * 0.72 + 28));
  }
  return errorDiffusion(gray, width, height, KERNELS.jarvis, 128, adaptive);
}

function buildBurnMask(gray, width, height, object, pxPerMm) {
  const mode = object.imgMode || 'grayscale';
  if (mode === 'grayscale' || mode === 'threshold') return null;
  if (mode === 'halftone' || mode === 'newsprint') {
    const cellPx = Math.max(1, Math.round((Number(object.imgDot) || 0.6) * pxPerMm));
    return orderedDither(gray, width, height, cellPx, mode === 'newsprint' ? 45 : Number(object.imgAngle) || 0, false);
  }
  if (mode === 'sketch') {
    return orderedDither(gray, width, height, Math.max(1, Math.round((Number(object.imgDot) || 0.6) * pxPerMm)), Number(object.imgAngle) || 45, true);
  }
  if (mode === 'smart') return smartBurn(gray, width, height);
  return errorDiffusion(gray, width, height, KERNELS[mode] || KERNELS.floyd, Number(object.threshold) || 128);
}

function quantize(value, levels = 10) {
  if (value <= 0) return 0;
  return Math.max(1, Math.round((value / 100) * levels)) / levels;
}

async function prepareGray(object, layer, doc) {
  const img = await loadImage(object.src);
  const dpi = Math.max(50, Math.min(600, Number(object.dpi) || 254));
  const pxPerMm = dpi / 25.4;
  const targetW = Math.max(8, Math.min(2600, Math.round(object.w * pxPerMm)));
  const targetH = Math.max(8, Math.min(2600, Math.round(object.h * pxPerMm)));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);
  const data = ctx.getImageData(0, 0, targetW, targetH).data;
  const gray = new Float32Array(targetW * targetH);
  for (let i = 0; i < targetW * targetH; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const a = data[i * 4 + 3] / 255;
    gray[i] = (0.299 * r + 0.587 * g + 0.114 * b) * a + 255 * (1 - a);
  }
  applyTone(gray, object);
  return { gray, width: targetW, height: targetH, pxPerMm, canvas, img };
}

export async function rasterizeImageObject(object, layer, doc, options = {}) {
  const maxS = Math.max(1, Number(doc.settings?.maxS) || 1000);
  const layerPower = Math.max(0, Math.min(100, Number(layer.power) || 0));
  const interval = Math.max(0.02, Number(layer.interval) || 0.1);
  const key = JSON.stringify([
    object.id,
    object.src.length,
    object.w,
    object.h,
    object.dpi,
    object.imgMode,
    object.threshold,
    object.invert,
    object.imgBrightness,
    object.imgContrast,
    object.imgGamma,
    object.imgDot,
    object.imgAngle,
    interval,
    layerPower,
    maxS,
    object.m,
  ]);
  if (!options.force && rasterCache.has(key)) return rasterCache.get(key);

  const prepared = await prepareGray(object, layer, doc);
  const { gray, width, height, pxPerMm } = prepared;
  const material = buildBurnMask(gray, width, height, object, pxPerMm);
  const moves = [];
  const rowStep = Math.max(1, Math.round(interval * pxPerMm));
  const mode = object.imgMode || 'grayscale';
  const binary = material !== null;

  for (let py = 0; py < height; py += rowStep) {
    const rowStartIndex = moves.length;
    const yLocal = object.h - ((py + 0.5) / height) * object.h;
    let runStart = -1;
    let runPower = 0;
    let runKey = 0;
    for (let px = 0; px <= width; px++) {
      let power = 0;
      if (px < width) {
        if (binary) {
          power = material[py * width + px] ? layerPower : 0;
        } else {
          const value = gray[py * width + px];
          if (mode === 'threshold') power = value < (Number(object.threshold) || 128) ? layerPower : 0;
          else power = value > 250 ? 0 : layerPower * (1 - value / 255);
          if (power > 0 && layerPower > 0) power = Math.round((power / layerPower) * 8) / 8 * layerPower;
        }
      }
      const key = power > 0 ? Math.round(power * 10) : 0;
      if (key > 0 && runStart < 0) {
        runStart = px;
        runKey = key;
        runPower = power;
      } else if (key > 0 && key === runKey) {
        // продолжаем штрих
      } else {
        if (runStart >= 0) {
          const x1 = (runStart / width) * object.w;
          const x2 = (Math.min(px, width) / width) * object.w;
          if (x2 - x1 > 0.015) {
            const [wx1, wy1] = apply(object.m, x1, yLocal);
            const [wx2, wy2] = apply(object.m, x2, yLocal);
            moves.push({ x0: wx1, y0: wy1, x1: wx2, y1: wy2, on: true, s: Math.round((runPower / 100) * maxS), row: py });
          }
          runStart = -1;
          runPower = 0;
          runKey = 0;
        }
        if (key > 0) {
          runStart = px;
          runKey = key;
          runPower = power;
        }
      }
    }
    if (moves.length > rowStartIndex) {
      moves[rowStartIndex].edgeStart = true;
      moves[moves.length - 1].edgeEnd = true;
    }
  }

  const warnings = [];
  if (moves.length > 150000) warnings.push('Очень много штрихов: увеличьте интервал или уменьшите DPI');
  const result = { moves, warnings, previewCanvas: prepared.canvas, burnMask: material, width, height };
  rasterCache.set(key, result);
  if (rasterCache.size > 10) rasterCache.delete(rasterCache.keys().next().value);
  return result;
}

// Миниатюра для выбора профиля: показывает, как растр будет выжигаться.
export async function rasterPreview(object, layer, doc) {
  const prepared = await prepareGray(object, layer, doc);
  const { gray, width, height, pxPerMm } = prepared;
  const material = buildBurnMask(gray, width, height, object, pxPerMm);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    let value = 255;
    if (material) value = material[i] ? 25 : 255;
    else value = 255 - gray[i];
    const offset = i * 4;
    image.data[offset] = value;
    image.data[offset + 1] = value;
    image.data[offset + 2] = value;
    image.data[offset + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

export function clearRasterCacheFor(id) {
  for (const key of rasterCache.keys()) {
    if (key.startsWith(`["${id}"`)) rasterCache.delete(key);
  }
}
