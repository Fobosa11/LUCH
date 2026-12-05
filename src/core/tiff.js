// Минимальный декодер baseline TIFF: 8/1 бит, uncompressed, PackBits, LZW,
// RGB / grayscale / palette, chunky и planar. 16-бит и JPEG-in-TIFF не поддержаны.

function readU16(view, offset, little) {
  return view.getUint16(offset, little);
}
function readU32(view, offset, little) {
  return view.getUint32(offset, little);
}

function packBitsDecode(bytes, expected = 0) {
  const out = [];
  let i = 0;
  while (i < bytes.length && (expected <= 0 || out.length < expected)) {
    const header = (bytes[i++] << 24) >> 24;
    if (header >= 0) {
      const count = header + 1;
      for (let k = 0; k < count && i < bytes.length; k++) out.push(bytes[i++]);
    } else if (header !== -128) {
      const count = 1 - header;
      const value = bytes[i++] ?? 0;
      for (let k = 0; k < count; k++) out.push(value);
    }
  }
  return Uint8Array.from(out);
}

function lzwDecode(bytes) {
  const out = [];
  let dict = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < 256; i++) dict.push([i]);
    dict.push(null, null);
  };
  reset();
  let codeSize = 9;
  let bitBuffer = 0;
  let bitCount = 0;
  let position = 0;
  let oldCode = null;
  const nextCode = () => {
    while (bitCount < codeSize && position < bytes.length) {
      bitBuffer = (bitBuffer << 8) | bytes[position++];
      bitCount += 8;
    }
    if (bitCount < codeSize) return -1;
    const code = (bitBuffer >> (bitCount - codeSize)) & ((1 << codeSize) - 1);
    bitCount -= codeSize;
    return code;
  };
  while (true) {
    const code = nextCode();
    if (code < 0 || code === 257) break;
    if (code === 256) {
      reset();
      codeSize = 9;
      oldCode = null;
      continue;
    }
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (oldCode != null) entry = [...dict[oldCode], dict[oldCode][0]];
    else break;
    out.push(...entry);
    if (oldCode != null && dict.length < 4096) {
      dict.push([...dict[oldCode], entry[0]]);
      if (dict.length === (1 << codeSize) && codeSize < 12) codeSize++;
    }
    oldCode = code;
  }
  return Uint8Array.from(out);
}

function readValues(view, little, type, count, valueOffset, bytes) {
  const size = { 1: 1, 2: 1, 3: 2, 4: 4 }[type] || 1;
  const total = size * count;
  let offset = valueOffset;
  if (total > 4) offset = readU32(view, valueOffset, little);
  const values = [];
  for (let i = 0; i < count; i++) {
    const at = offset + i * size;
    if (at + size > bytes.length) break;
    if (type === 3) values.push(readU16(view, at, little));
    else if (type === 4) values.push(readU32(view, at, little));
    else values.push(bytes[at]);
  }
  return values;
}

export function looksLikeTiff(bytes) {
  return bytes?.length >= 4 && (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  );
}

export function decodeTiff(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!looksLikeTiff(bytes)) throw new Error('Это не TIFF');
  const little = bytes[0] === 0x49;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ifdOffset = readU32(view, 4, little);
  if (ifdOffset + 2 > bytes.length) throw new Error('Повреждённый TIFF');
  const count = readU16(view, ifdOffset, little);
  const tags = new Map();
  for (let i = 0; i < count; i++) {
    const offset = ifdOffset + 2 + i * 12;
    if (offset + 12 > bytes.length) break;
    const tag = readU16(view, offset, little);
    const type = readU16(view, offset + 2, little);
    const amount = readU32(view, offset + 4, little);
    const valueOffset = offset + 8;
    tags.set(tag, { type, count: amount, valueOffset });
  }
  const get = (tag, fallback, count = 1) => {
    const entry = tags.get(tag);
    if (!entry) return fallback;
    return readValues(view, little, entry.type, entry.count || count, entry.valueOffset, bytes);
  };
  const width = Number(get(256, [0])[0]);
  const height = Number(get(257, [0])[0]);
  if (!width || !height) throw new Error('TIFF без размеров');
  const bits = get(258, [8])[0] || 8;
  const compression = Number(get(259, [1])[0]) || 1;
  const photometric = Number(get(262, [1])[0]);
  const stripOffsets = get(273, []).map(Number);
  const samplesPerPixel = Number(get(277, [1])[0]) || 1;
  const rowsPerStrip = Number(get(278, [height])[0]) || height;
  const stripByteCounts = get(279, []).map(Number);
  const planar = Number(get(284, [1])[0]) || 1;
  const predictor = Number(get(317, [1])[0]) || 1;
  const colorMap = get(320, []);
  if (bits !== 8 && bits !== 1) throw new Error(`TIFF ${bits} бит/канал пока не поддерживается`);
  if (!stripOffsets.length) throw new Error('TIFF без полос данных');

  const strips = [];
  let expectedRows = height;
  for (let i = 0; i < stripOffsets.length && expectedRows > 0; i++) {
    const start = stripOffsets[i];
    const length = stripByteCounts[i] || (i === stripOffsets.length - 1 ? bytes.length - start : rowsPerStrip * width * samplesPerPixel);
    let raw = bytes.subarray(start, Math.min(bytes.length, start + length));
    if (compression === 32773) raw = packBitsDecode(raw);
    else if (compression === 5) raw = lzwDecode(raw);
    else if (compression !== 1) throw new Error(`Сжатие TIFF ${compression} не поддерживается`);
    strips.push(raw);
    expectedRows -= rowsPerStrip;
  }
  let data = new Uint8Array(strips.reduce((sum, strip) => sum + strip.length, 0));
  let cursor = 0;
  for (const strip of strips) {
    data.set(strip, cursor);
    cursor += strip.length;
  }
  if (predictor === 2) {
    for (let row = 0; row < height; row++) {
      const base = row * width * samplesPerPixel;
      for (let x = 1; x < width; x++) {
        for (let c = 0; c < samplesPerPixel; c++) {
          const index = base + x * samplesPerPixel + c;
          if (index < data.length) data[index] = (data[index] + data[index - samplesPerPixel]) & 255;
        }
      }
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  const bitValue = (index) => data[Math.floor(index / 8)] & (1 << (7 - (index % 8)));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4;
      const readChannel = (plane, px, py) => {
        if (bits === 1) {
          const index = (py * width + px) + plane * width * height;
          return bitValue(index) ? 255 : 0;
        }
        if (planar === 2) return data[plane * width * height + py * width + px] ?? 0;
        return data[(py * width + px) * samplesPerPixel + plane] ?? 0;
      };
      let r;
      let g;
      let b;
      if (photometric === 3 && colorMap.length) {
        const index = readChannel(0, x, y);
        const mapIndex = bits === 1 ? (index ? 1 : 0) : index;
        const size = colorMap.length / 3;
        r = (colorMap[mapIndex] || 0) / 257;
        g = (colorMap[size + mapIndex] || 0) / 257;
        b = (colorMap[size * 2 + mapIndex] || 0) / 257;
      } else if (photometric === 2 || samplesPerPixel >= 3) {
        r = readChannel(0, x, y);
        g = readChannel(1, x, y);
        b = readChannel(2, x, y);
      } else {
        r = g = b = readChannel(0, x, y);
        if (photometric === 0) r = g = b = 255 - r;
      }
      rgba[target] = r;
      rgba[target + 1] = g;
      rgba[target + 2] = b;
      rgba[target + 3] = 255;
    }
  }
  return { width, height, data: rgba };
}

export function tiffToDataUrl(input) {
  const decoded = decodeTiff(input);
  const canvas = document.createElement('canvas');
  canvas.width = decoded.width;
  canvas.height = decoded.height;
  const context = canvas.getContext('2d');
  const imageData = context.createImageData(decoded.width, decoded.height);
  imageData.data.set(decoded.data);
  context.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

export function tiffBytesFromBase64(base64) {
  const binary = atob(String(base64).replace(/^data:[^,]+,/, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
