'use strict';

// Turns a candidate reading into the second image MiniCPM-OCR Jev compares the
// page against. Jev was trained on (original crop, rendered text) pairs, so the
// rendered image only has to be plainly legible: a public-domain 8x8 bitmap font
// is enough, and it keeps the renderer pure JavaScript. No Electron, no native
// image library, no filesystem.

const zlib = require('node:zlib');
const { createBitmap } = require('./ocr-image');
const { glyphFor } = require('./font8x8');

const DEFAULT_WIDTH = 1000;
const DEFAULT_HEIGHT = 120;
const MAX_TEXT_CHARS = 2000;
const MARGIN_X = 8;
const MARGIN_Y = 6;
const GLYPH = 8;
const LINE_GAP = 2;

function wrapText(text, columns) {
  const width = Math.max(1, Math.trunc(columns));
  const lines = [];
  for (const rawLine of String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = rawLine.replace(/[ \t]+/g, ' ').trim();
    if (!trimmed) continue;
    let line = '';
    for (const word of trimmed.split(' ')) {
      if (!line) {
        line = word;
        continue;
      }
      if (line.length + 1 + word.length <= width) {
        line = `${line} ${word}`;
        continue;
      }
      lines.push(line);
      line = word;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function splitLongWords(lines, columns) {
  const width = Math.max(1, Math.trunc(columns));
  const out = [];
  for (const line of lines) {
    if (line.length <= width) {
      out.push(line);
      continue;
    }
    for (let index = 0; index < line.length; index += width) {
      out.push(line.slice(index, index + width));
    }
  }
  return out;
}

function chooseLayout(text, width, height) {
  const safeText = Array.from(String(text == null ? '' : text))
    .slice(0, MAX_TEXT_CHARS)
    .join('');
  const maxScale = Math.max(1, Math.min(12, Math.floor((height - MARGIN_Y * 2) / 10)));
  for (let scale = maxScale; scale >= 1; scale -= 1) {
    const lineHeight = GLYPH * scale + LINE_GAP;
    const columns = Math.floor((width - MARGIN_X * 2) / (GLYPH * scale));
    if (columns < 2) continue;
    const rows = Math.floor((height - MARGIN_Y * 2) / lineHeight);
    if (rows < 1) continue;
    let lines = splitLongWords(wrapText(safeText, columns), columns);
    if (lines.length <= rows) {
      return { scale, columns, lineHeight, lines };
    }
    if (scale === 1) {
      lines = lines.slice(0, rows);
      return { scale, columns, lineHeight, lines };
    }
  }
  return { scale: 1, columns: Math.max(2, Math.floor(width / GLYPH)), lineHeight: GLYPH + LINE_GAP, lines: [] };
}

function renderTextBitmap({ text, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT } = {}) {
  const safeWidth = Math.max(16, Math.trunc(Number(width) || DEFAULT_WIDTH));
  const safeHeight = Math.max(16, Math.trunc(Number(height) || DEFAULT_HEIGHT));
  const bitmap = createBitmap(safeWidth, safeHeight, 255);
  const layout = chooseLayout(text, safeWidth, safeHeight);
  const originY = MARGIN_Y;
  for (let lineIndex = 0; lineIndex < layout.lines.length; lineIndex += 1) {
    const line = layout.lines[lineIndex];
    const top = originY + lineIndex * layout.lineHeight;
    for (let charIndex = 0; charIndex < line.length; charIndex += 1) {
      const code = line.charCodeAt(charIndex);
      const glyph = glyphFor(code >= 32 && code <= 126 ? code : 63);
      const left = MARGIN_X + charIndex * GLYPH * layout.scale;
      for (let row = 0; row < GLYPH; row += 1) {
        const bits = glyph[row];
        for (let column = 0; column < GLYPH; column += 1) {
          if (!(bits & (1 << column))) continue;
          for (let dy = 0; dy < layout.scale; dy += 1) {
            const y = top + row * layout.scale + dy;
            if (y >= safeHeight) continue;
            for (let dx = 0; dx < layout.scale; dx += 1) {
              const x = left + column * layout.scale + dx;
              if (x >= safeWidth) continue;
              const index = (y * safeWidth + x) * 4;
              bitmap.data[index] = 0;
              bitmap.data[index + 1] = 0;
              bitmap.data[index + 2] = 0;
              bitmap.data[index + 3] = 255;
            }
          }
        }
      }
    }
  }
  return bitmap;
}

let crcTable = null;

function crc32(buffer) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      }
      crcTable[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc = crcTable[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

// Minimal RGBA PNG encoder. The bitmap is four bytes per pixel in an unknown
// channel order; the renderer only uses black and white, so R/G/B map cleanly.
function encodePng(bitmap) {
  const { width, height, data } = bitmap;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = y * (stride + 1) + 1 + x * 4;
      raw[to] = data[from];
      raw[to + 1] = data[from + 1];
      raw[to + 2] = data[from + 2];
      raw[to + 3] = 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function textImagePng(options) {
  return encodePng(renderTextBitmap(options));
}

function textImageDataUrl(options) {
  return `data:image/png;base64,${textImagePng(options).toString('base64')}`;
}

module.exports = {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  MAX_TEXT_CHARS,
  wrapText,
  splitLongWords,
  chooseLayout,
  renderTextBitmap,
  encodePng,
  textImagePng,
  textImageDataUrl,
  crc32
};
