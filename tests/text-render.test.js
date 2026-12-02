import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import {
  chooseLayout,
  crc32,
  encodePng,
  renderTextBitmap,
  splitLongWords,
  textImageDataUrl,
  textImagePng,
  wrapText
} from '../src/main/text-render.js';

function darkPixels(bitmap) {
  let count = 0;
  for (let index = 0; index < bitmap.data.length; index += 4) {
    if (bitmap.data[index] < 128) count += 1;
  }
  return count;
}

function pngChunks(png) {
  const chunks = [];
  let offset = 8;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset += 12 + length;
  }
  return chunks;
}

describe('text layout', () => {
  it('wraps words and keeps paragraph breaks as separate lines', () => {
    expect(wrapText('one two three four', 9)).toEqual(['one two', 'three', 'four']);
    expect(wrapText('first\nsecond', 40)).toEqual(['first', 'second']);
    expect(wrapText('', 40)).toEqual([]);
  });

  it('splits words longer than a line instead of dropping them', () => {
    expect(splitLongWords(['abcdefghij'], 4)).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('picks a scale that fits the text into the crop', () => {
    const layout = chooseLayout('one line', 400, 40);
    expect(layout.scale).toBeGreaterThanOrEqual(1);
    expect(layout.lines).toEqual(['one line']);
    expect(layout.lines.length).toBeLessThanOrEqual(3);

    const dense = chooseLayout('word '.repeat(400), 300, 60);
    expect(dense.lines.length).toBeGreaterThan(0);
    expect(dense.scale).toBeGreaterThanOrEqual(1);
  });
});

describe('text bitmap rendering', () => {
  it('draws dark glyphs on a white page', () => {
    const bitmap = renderTextBitmap({ text: 'The river after rain.', width: 600, height: 60 });
    expect(bitmap.width).toBe(600);
    expect(bitmap.height).toBe(60);
    expect(darkPixels(bitmap)).toBeGreaterThan(50);
    expect(bitmap.data[3]).toBe(255);
  });

  it('returns a blank page for empty text', () => {
    const bitmap = renderTextBitmap({ text: '', width: 120, height: 40 });
    expect(darkPixels(bitmap)).toBe(0);
  });

  it('renders an unknown character as a question mark rather than crashing', () => {
    const bitmap = renderTextBitmap({ text: 'caf\u00e9 \u2713', width: 300, height: 50 });
    expect(darkPixels(bitmap)).toBeGreaterThan(10);
  });
});

describe('png encoding', () => {
  it('writes a valid RGBA png with the expected dimensions', () => {
    const bitmap = renderTextBitmap({ text: 'Moss and wet stone.', width: 240, height: 48 });
    const png = encodePng(bitmap);
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
    const chunks = pngChunks(png);
    expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(chunks[0].data.readUInt32BE(0)).toBe(240);
    expect(chunks[0].data.readUInt32BE(4)).toBe(48);
    expect(chunks[0].data[8]).toBe(8);
    expect(chunks[0].data[9]).toBe(6);
    const inflated = zlib.inflateSync(chunks[1].data);
    expect(inflated.length).toBe((240 * 4 + 1) * 48);
  });

  it('serves the image as a base64 data url', () => {
    const url = textImageDataUrl({ text: 'hello', width: 120, height: 40 });
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    expect(Buffer.from(url.split(',')[1], 'base64')).toEqual(
      textImagePng({ text: 'hello', width: 120, height: 40 })
    );
  });

  it('computes the standard crc32 for a known string', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});
