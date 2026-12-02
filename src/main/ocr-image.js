'use strict';

// Local image repair for page regions. Everything here works on a plain
// `{ width, height, data }` bitmap in the same layout Electron's
// `nativeImage.getBitmap()` returns (four bytes per pixel). Nothing imports
// Electron, so the whole pipeline is unit-testable, and no native image
// dependency is needed. Channel order is never assumed: luminance is the mean
// of the first three bytes and every repair scales or mixes channels uniformly.

const MAX_BITMAP_PIXELS = 40_000_000;
const MAX_REPAIR_PIXELS = 6_000_000;

class ImageOpError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ImageOpError';
    this.code = code;
    this.details = details;
  }
}

function assertBitmap(bitmap, { limit = MAX_BITMAP_PIXELS, name = 'page image' } = {}) {
  if (!bitmap || !Buffer.isBuffer(bitmap.data)) {
    throw new ImageOpError('INVALID_BITMAP', `A ${name} is required.`);
  }
  const width = Math.trunc(Number(bitmap.width));
  const height = Math.trunc(Number(bitmap.height));
  if (!(width > 0) || !(height > 0)) {
    throw new ImageOpError('INVALID_BITMAP', `The ${name} has no size.`);
  }
  if (width * height > limit) {
    throw new ImageOpError(
      'BITMAP_TOO_LARGE',
      `The ${name} is too large to work on.`,
      `${width}x${height}`
    );
  }
  if (bitmap.data.length < width * height * 4) {
    throw new ImageOpError('INVALID_BITMAP', `The ${name} data is incomplete.`);
  }
  return { width, height, data: bitmap.data };
}

function createBitmap(width, height, fill = 255) {
  const safeWidth = Math.max(1, Math.trunc(width));
  const safeHeight = Math.max(1, Math.trunc(height));
  const data = Buffer.alloc(safeWidth * safeHeight * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = fill;
    data[index + 1] = fill;
    data[index + 2] = fill;
    data[index + 3] = 255;
  }
  return { width: safeWidth, height: safeHeight, data };
}

function clampChannel(value) {
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return value | 0;
}

function clampBox(bitmap, box) {
  const { width, height } = assertBitmap(bitmap);
  const x = Math.max(0, Math.min(width - 1, Math.trunc(Number(box && box.x) || 0)));
  const y = Math.max(0, Math.min(height - 1, Math.trunc(Number(box && box.y) || 0)));
  const wantedWidth = Math.trunc(Number(box && box.width) || 0);
  const wantedHeight = Math.trunc(Number(box && box.height) || 0);
  const safeWidth = Math.max(1, Math.min(width - x, wantedWidth));
  const safeHeight = Math.max(1, Math.min(height - y, wantedHeight));
  return { x, y, width: safeWidth, height: safeHeight };
}

function cropBitmap(bitmap, box) {
  const source = assertBitmap(bitmap);
  const safe = clampBox(bitmap, box);
  const data = Buffer.alloc(safe.width * safe.height * 4);
  for (let row = 0; row < safe.height; row += 1) {
    const from = ((safe.y + row) * source.width + safe.x) * 4;
    source.data.copy(data, row * safe.width * 4, from, from + safe.width * 4);
  }
  return { width: safe.width, height: safe.height, data };
}

// Crop with a little breathing room so a clipped ascender or descender still
// has context when the photo reader looks at it again.
function cropWithMargin(bitmap, box, { marginX = 0, marginY = 0 } = {}) {
  const safe = clampBox(bitmap, box);
  const { width, height } = assertBitmap(bitmap);
  const left = Math.max(0, safe.x - Math.max(0, Math.trunc(marginX)));
  const top = Math.max(0, safe.y - Math.max(0, Math.trunc(marginY)));
  const right = Math.min(width, safe.x + safe.width + Math.max(0, Math.trunc(marginX)));
  const bottom = Math.min(height, safe.y + safe.height + Math.max(0, Math.trunc(marginY)));
  return cropBitmap(bitmap, {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top)
  });
}

function luminance(data, index) {
  return (data[index] + data[index + 1] + data[index + 2]) / 3;
}

function luminanceHistogram(bitmap) {
  const { width, height, data } = assertBitmap(bitmap);
  const histogram = new Uint32Array(256);
  for (let index = 0; index < width * height * 4; index += 4) {
    histogram[Math.round(luminance(data, index))] += 1;
  }
  return histogram;
}

function percentileFromHistogram(histogram, total, fraction) {
  const target = Math.max(0, Math.min(total, Math.round(total * fraction)));
  let seen = 0;
  for (let value = 0; value < histogram.length; value += 1) {
    seen += histogram[value];
    if (seen >= target) return value;
  }
  return histogram.length - 1;
}

// Auto-contrast on the region only. A nearly flat region is returned untouched
// so a blank patch does not get amplified into noise.
function levelsNormalize(bitmap, { lowFraction = 0.02, highFraction = 0.98 } = {}) {
  const source = assertBitmap(bitmap, { limit: MAX_REPAIR_PIXELS, name: 'region' });
  const histogram = luminanceHistogram(source);
  const total = source.width * source.height;
  const low = percentileFromHistogram(histogram, total, lowFraction);
  const high = percentileFromHistogram(histogram, total, highFraction);
  const out = Buffer.from(source.data);
  if (high - low < 8) return { width: source.width, height: source.height, data: out };
  const scale = 255 / (high - low);
  const lut = new Uint8Array(256);
  for (let value = 0; value < 256; value += 1) {
    lut[value] = clampChannel(Math.round((value - low) * scale));
  }
  for (let index = 0; index < out.length; index += 4) {
    out[index] = lut[out[index]];
    out[index + 1] = lut[out[index + 1]];
    out[index + 2] = lut[out[index + 2]];
  }
  return { width: source.width, height: source.height, data: out };
}

// A small unsharp mask on top of a 3x3 box blur. Cheap, deterministic, and
// enough to pull thin pencil strokes away from paper texture.
function unsharp(bitmap, { amount = 0.7 } = {}) {
  const source = assertBitmap(bitmap, { limit: MAX_REPAIR_PIXELS, name: 'region' });
  const { width, height } = source;
  const data = source.data;
  const out = Buffer.from(data);
  const strength = Math.max(0, Math.min(2, Number(amount) || 0));
  if (strength === 0 || width < 3 || height < 3) {
    return { width, height, data: out };
  }
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            sum += data[((y + dy) * width + (x + dx)) * 4 + channel];
          }
        }
        const blurred = sum / 9;
        const sharpened = data[index + channel] + strength * (data[index + channel] - blurred);
        out[index + channel] = clampChannel(Math.round(sharpened));
      }
    }
  }
  return { width, height, data: out };
}

function scale2x(bitmap) {
  const source = assertBitmap(bitmap, { limit: MAX_REPAIR_PIXELS, name: 'region' });
  const width = source.width * 2;
  const height = source.height * 2;
  const out = Buffer.alloc(width * height * 4);
  const data = source.data;
  const sample = (srcWidth, srcHeight, fx, fy) => {
    const x = Math.max(0, Math.min(srcWidth - 1, fx));
    const y = Math.max(0, Math.min(srcHeight - 1, fy));
    return (y * srcWidth + x) * 4;
  };
  for (let y = 0; y < height; y += 1) {
    const sy = (y - 0.5) / 2;
    const y0 = Math.floor(sy);
    const wy = sy - y0;
    for (let x = 0; x < width; x += 1) {
      const sx = (x - 0.5) / 2;
      const x0 = Math.floor(sx);
      const wx = sx - x0;
      const target = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const a = data[sample(source.width, source.height, x0, y0) + channel];
        const b = data[sample(source.width, source.height, x0 + 1, y0) + channel];
        const c = data[sample(source.width, source.height, x0, y0 + 1) + channel];
        const d = data[sample(source.width, source.height, x0 + 1, y0 + 1) + channel];
        const top = a + (b - a) * wx;
        const bottom = c + (d - c) * wx;
        out[target + channel] = clampChannel(Math.round(top + (bottom - top) * wy));
      }
    }
  }
  return { width, height, data: out };
}

// Small-angle deskew on a white canvas. The result keeps the source size so a
// rotated region never needs fresh geometry.
function rotateSmallAngle(bitmap, degrees) {
  const source = assertBitmap(bitmap, { limit: MAX_REPAIR_PIXELS, name: 'region' });
  const angle = Math.max(-5, Math.min(5, Number(degrees) || 0));
  if (Math.abs(angle) < 0.05) {
    return { width: source.width, height: source.height, data: Buffer.from(source.data) };
  }
  const { width, height, data } = source;
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      const sx = cos * dx + sin * dy + centerX;
      const sy = -sin * dx + cos * dy + centerY;
      const target = (y * width + x) * 4;
      const inside = sx >= 0 && sy >= 0 && sx <= width - 1 && sy <= height - 1;
      if (!inside) {
        out[target] = 255;
        out[target + 1] = 255;
        out[target + 2] = 255;
        out[target + 3] = 255;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const wx = sx - x0;
      const wy = sy - y0;
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      for (let channel = 0; channel < 4; channel += 1) {
        const a = data[(y0 * width + x0) * 4 + channel];
        const b = data[(y0 * width + x1) * 4 + channel];
        const c = data[(y1 * width + x0) * 4 + channel];
        const d = data[(y1 * width + x1) * 4 + channel];
        const top = a + (b - a) * wx;
        const bottom = c + (d - c) * wx;
        out[target + channel] = clampChannel(Math.round(top + (bottom - top) * wy));
      }
    }
  }
  return { width, height, data: out };
}

module.exports = {
  MAX_BITMAP_PIXELS,
  MAX_REPAIR_PIXELS,
  ImageOpError,
  assertBitmap,
  createBitmap,
  clampBox,
  cropBitmap,
  cropWithMargin,
  luminanceHistogram,
  levelsNormalize,
  unsharp,
  scale2x,
  rotateSmallAngle
};
