import { beforeEach, describe, expect, it } from 'vitest';
import {
  ImageOpError,
  assertBitmap,
  createBitmap,
  cropBitmap,
  cropWithMargin,
  levelsNormalize,
  luminanceHistogram,
  rotateSmallAngle,
  scale2x,
  unsharp
} from '../src/main/ocr-image.js';

function pageBitmap(width, height, bands = []) {
  const data = Buffer.alloc(width * height * 4, 255);
  for (const band of bands) {
    for (let y = band.top; y <= band.bottom; y += 1) {
      for (let x = band.left ?? 0; x < (band.right ?? width); x += 1) {
        const index = (y * width + x) * 4;
        data[index] = 0;
        data[index + 1] = 0;
        data[index + 2] = 0;
        data[index + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

function pixelAt(bitmap, x, y) {
  const index = (y * bitmap.width + x) * 4;
  return [bitmap.data[index], bitmap.data[index + 1], bitmap.data[index + 2]];
}

function luminanceRange(bitmap) {
  const histogram = luminanceHistogram(bitmap);
  let low = -1;
  let high = -1;
  for (let value = 0; value < histogram.length; value += 1) {
    if (!histogram[value]) continue;
    if (low === -1) low = value;
    high = value;
  }
  return { low, high };
}

let page;

beforeEach(() => {
  page = pageBitmap(40, 30, [{ top: 10, bottom: 12, left: 5, right: 20 }]);
});

describe('bitmap helpers', () => {
  it('creates a white bitmap with every pixel opaque', () => {
    const bitmap = createBitmap(3, 2);
    expect(bitmap.width).toBe(3);
    expect(bitmap.data.length).toBe(24);
    expect(pixelAt(bitmap, 2, 1)).toEqual([255, 255, 255]);
    expect(bitmap.data[3]).toBe(255);
  });

  it('rejects missing, partial, or oversized bitmaps', () => {
    expect(() => assertBitmap(null)).toThrow(ImageOpError);
    expect(() => assertBitmap({ width: 2, height: 2, data: Buffer.alloc(3) })).toThrow(
      ImageOpError
    );
    expect(() =>
      assertBitmap({ width: 100000, height: 100000, data: Buffer.alloc(4) })
    ).toThrow(ImageOpError);
  });

  it('crops to the requested box and clamps it to the page', () => {
    const cropped = cropBitmap(page, { x: 5, y: 10, width: 15, height: 3 });
    expect(cropped.width).toBe(15);
    expect(cropped.height).toBe(3);
    expect(pixelAt(cropped, 0, 0)).toEqual([0, 0, 0]);

    const clamped = cropBitmap(page, { x: 35, y: 28, width: 100, height: 100 });
    expect(clamped.width).toBe(5);
    expect(clamped.height).toBe(2);
    expect(pixelAt(clamped, 4, 1)).toEqual([255, 255, 255]);
  });

  it('crops with margin but never outside the page', () => {
    const wide = cropWithMargin(page, { x: 5, y: 10, width: 15, height: 3 }, { marginX: 10, marginY: 10 });
    expect(wide.width).toBe(30);
    expect(wide.height).toBe(23);
    expect(wide.height).toBeLessThanOrEqual(page.height);
  });
});

describe('image repair', () => {
  it('stretches a flat-contrast region toward full levels', () => {
    const lowContrast = pageBitmap(30, 10);
    // Repaint paper and ink as near neighbours so the stretch has room to work.
    for (let index = 0; index < lowContrast.data.length; index += 4) {
      lowContrast.data[index] = 200;
      lowContrast.data[index + 1] = 200;
      lowContrast.data[index + 2] = 200;
    }
    for (let y = 4; y <= 5; y += 1) {
      for (let x = 4; x < 26; x += 1) {
        const index = (y * lowContrast.width + x) * 4;
        lowContrast.data[index] = 170;
        lowContrast.data[index + 1] = 170;
        lowContrast.data[index + 2] = 170;
      }
    }
    const before = luminanceRange(lowContrast);
    const repaired = levelsNormalize(lowContrast);
    const after = luminanceRange(repaired);
    expect(after.high).toBe(255);
    expect(after.high - after.low).toBeGreaterThan(before.high - before.low);
  });

  it('leaves a flat region untouched instead of amplifying noise', () => {
    const flat = createBitmap(8, 8, 210);
    const repaired = levelsNormalize(flat);
    expect(Array.from(repaired.data)).toEqual(Array.from(flat.data));
  });

  it('sharpens edges without changing size, and does nothing at zero strength', () => {
    const sharpened = unsharp(page, { amount: 0.8 });
    expect(sharpened.width).toBe(page.width);
    expect(sharpened.height).toBe(page.height);
    const untouched = unsharp(page, { amount: 0 });
    expect(Array.from(untouched.data)).toEqual(Array.from(page.data));
  });

  it('doubles the bitmap with bilinear scaling', () => {
    const doubled = scale2x(page);
    expect(doubled.width).toBe(page.width * 2);
    expect(doubled.height).toBe(page.height * 2);
    expect(pixelAt(doubled, 0, 0)).toEqual([255, 255, 255]);
    expect(pixelAt(doubled, 12, 24)).toEqual([0, 0, 0]);
  });

  it('deskews on a white canvas without changing size', () => {
    const rotated = rotateSmallAngle(page, 1.5);
    expect(rotated.width).toBe(page.width);
    expect(rotated.height).toBe(page.height);
    expect(pixelAt(rotated, 0, 0)).toEqual([255, 255, 255]);
    const noop = rotateSmallAngle(page, 0);
    expect(Array.from(noop.data)).toEqual(Array.from(page.data));
  });
});
