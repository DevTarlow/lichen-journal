import { describe, expect, it } from 'vitest';
import {
  MAX_REGIONS,
  alignTextToBands,
  cropRegion,
  detectLineBands,
  groupBandsIntoParagraphs,
  inkStats,
  joinRegionTexts,
  otsuThreshold,
  partitionRanges,
  splitOcrText
} from '../src/main/ocr-segment.js';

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

const LINES = [
  { top: 20, bottom: 34 },
  { top: 60, bottom: 74 },
  { top: 100, bottom: 114 },
  { top: 140, bottom: 154 }
];

describe('page geometry', () => {
  it('finds the inked lines and ignores blank paper', () => {
    const page = pageBitmap(200, 200, LINES);
    const bands = detectLineBands(page);
    expect(bands.map((band) => [band.top, band.bottom])).toEqual(
      LINES.map((line) => [line.top, line.bottom])
    );
    expect(detectLineBands(pageBitmap(200, 200))).toEqual([]);
  });

  it('drops a single-row speck and merges runs inside one line', () => {
    const page = pageBitmap(200, 120, [
      { top: 20, bottom: 20 },
      { top: 50, bottom: 52 },
      { top: 54, bottom: 56 }
    ]);
    const bands = detectLineBands(page);
    expect(bands).toHaveLength(1);
    expect(bands[0].top).toBe(50);
    expect(bands[0].bottom).toBe(56);
  });

  it('picks a threshold between paper and ink', () => {
    const histogram = new Uint32Array(256);
    histogram[20] = 1000;
    histogram[230] = 4000;
    const threshold = otsuThreshold(histogram);
    expect(threshold).toBeGreaterThanOrEqual(20);
    expect(threshold).toBeLessThan(230);
  });

  it('splits paragraphs on a larger gap', () => {
    const evenlySpaced = [
      { top: 20, bottom: 34, height: 15 },
      { top: 50, bottom: 64, height: 15 },
      { top: 80, bottom: 94, height: 15 }
    ];
    expect(groupBandsIntoParagraphs(evenlySpaced)).toHaveLength(1);

    const withBreak = [
      { top: 20, bottom: 34, height: 15 },
      { top: 50, bottom: 64, height: 15 },
      { top: 130, bottom: 144, height: 15 }
    ];
    const paragraphs = groupBandsIntoParagraphs(withBreak);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toHaveLength(2);
    expect(paragraphs[1]).toHaveLength(1);
  });

  it('keeps paragraph breaks when the reader output is split', () => {
    expect(splitOcrText('one\n\n two \n\n\nthree')).toEqual([
      { text: 'one', blankBefore: false },
      { text: 'two', blankBefore: true },
      { text: 'three', blankBefore: true }
    ]);
    expect(splitOcrText('   \n\n ')).toEqual([]);
  });
});

describe('text to band alignment', () => {
  const lines = splitOcrText('LICHEN JOURNAL\nThe river after rain.\nMoss and wet stone.');

  it('maps one line to one band when the counts match', () => {
    const bands = [
      { top: 10, bottom: 24, height: 15 },
      { top: 40, bottom: 54, height: 15 },
      { top: 70, bottom: 84, height: 15 }
    ];
    const regions = alignTextToBands(lines, bands, { width: 100, height: 200 });
    expect(regions).toHaveLength(3);
    expect(regions.map((region) => region.text)).toEqual(
      lines.map((line) => line.text)
    );
    expect(regions[0].box).toEqual({ x: 0, y: 10, width: 100, height: 15 });
  });

  it('groups extra bands under their line', () => {
    const bands = [
      { top: 10, bottom: 18, height: 9 },
      { top: 20, bottom: 28, height: 9 },
      { top: 40, bottom: 48, height: 9 },
      { top: 60, bottom: 68, height: 9 },
      { top: 70, bottom: 78, height: 9 },
      { top: 90, bottom: 98, height: 9 }
    ];
    const regions = alignTextToBands(lines, bands, { width: 100, height: 200 });
    expect(regions).toHaveLength(3);
    expect(regions[0].box).toEqual({ x: 0, y: 10, width: 100, height: 19 });
    expect(regions[2].box).toEqual({ x: 0, y: 70, width: 100, height: 29 });
  });

  it('keeps a tall unaligned sketch band separate from normal text lines', () => {
    const twoLines = splitOcrText('First line.\nSecond line.');
    const bands = [
      { top: 10, bottom: 24, height: 15 },
      { top: 40, bottom: 130, height: 91 },
      { top: 150, bottom: 164, height: 15 }
    ];
    const regions = alignTextToBands(twoLines, bands, { width: 100, height: 200 });
    expect(regions).toHaveLength(3);
    expect(regions[0].text).toBe('First line.');
    expect(regions[1].text).toBe('');
    expect(regions[1].box).toEqual({ x: 0, y: 40, width: 100, height: 91 });
    expect(regions[2].text).toBe('Second line.');
  });

  it('turns bands into sketch regions when OCR returns no text', () => {
    const bands = [{ top: 30, bottom: 110, height: 81 }];
    const regions = alignTextToBands([], bands, { width: 100, height: 200 });
    expect(regions).toHaveLength(1);
    expect(regions[0].text).toBe('');
    expect(regions[0].box).toEqual({ x: 0, y: 30, width: 100, height: 81 });
  });

  it('groups extra lines under their band', () => {
    const moreLines = splitOcrText('a\nb\nc\nd');
    const bands = [
      { top: 10, bottom: 30, height: 21 },
      { top: 50, bottom: 70, height: 21 }
    ];
    const regions = alignTextToBands(moreLines, bands, { width: 100, height: 200 });
    expect(regions).toHaveLength(2);
    expect(regions[0].text).toBe('a\nb');
    expect(regions[1].text).toBe('c\nd');
  });

  it('falls back to one page region without usable bands', () => {
    const regions = alignTextToBands(lines, [], { width: 100, height: 200 });
    expect(regions).toHaveLength(1);
    expect(regions[0].text).toBe('LICHEN JOURNAL\nThe river after rain.\nMoss and wet stone.');
    expect(regions[0].box).toEqual({ x: 0, y: 0, width: 100, height: 200 });
  });

  it('falls back to one page region when a collapsed giant band is mixed with edge slivers', () => {
    const poem = splitOcrText('line 1\nline 2\nline 3\nline 4\nline 5\nline 6');
    const bands = [
      { top: 45, bottom: 51, height: 7 },
      { top: 121, bottom: 581, height: 461 },
      { top: 616, bottom: 749, height: 134 }
    ];
    const regions = alignTextToBands(poem, bands, { width: 500, height: 750 });
    expect(regions).toHaveLength(1);
    expect(regions[0].box).toEqual({ x: 0, y: 0, width: 500, height: 750 });
    expect(regions[0].text).toBe('line 1\nline 2\nline 3\nline 4\nline 5\nline 6');
  });

  it('bounds the region count by merging adjacent lines', () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      text: `line ${index}`,
      blankBefore: false
    }));
    const bands = many.map((_, index) => ({ top: index * 20, bottom: index * 20 + 10, height: 11 }));
    const regions = alignTextToBands(many, bands, { width: 100, height: 700 });
    expect(regions.length).toBeLessThanOrEqual(MAX_REGIONS);
    expect(regions.length).toBeGreaterThan(1);
    expect(regions[0].text).toContain('line 0');
  });

  it('splits items into contiguous non-empty ranges', () => {
    expect(partitionRanges(5, 2)).toEqual([
      [0, 2],
      [2, 5]
    ]);
    expect(partitionRanges(4, 3)).toEqual([
      [0, 1],
      [1, 2],
      [2, 4]
    ]);
    expect(partitionRanges(2, 10)).toHaveLength(2);
  });

  it('joins regions back into text without inventing paragraph breaks', () => {
    const regions = [
      { text: 'one', blankBefore: false },
      { text: '', blankBefore: false },
      { text: 'two', blankBefore: false },
      { text: 'three', blankBefore: true }
    ];
    expect(joinRegionTexts(regions)).toBe('one\ntwo\n\nthree');
  });
});

describe('region crops', () => {
  it('measures ink so a drawing can be told from blank paper', () => {
    const page = pageBitmap(200, 200, [{ top: 40, bottom: 90, left: 20, right: 180 }]);
    const stats = inkStats(page, { x: 0, y: 40, width: 200, height: 51 });
    expect(stats.darkRatio).toBeGreaterThan(0.5);
    expect(stats.inkedRows).toBeGreaterThan(40);

    const blank = inkStats(page, { x: 0, y: 150, width: 200, height: 40 });
    expect(blank.darkRatio).toBeLessThan(0.05);
  });

  it('crops a region with room above and below the line', () => {
    const page = pageBitmap(200, 200, LINES);
    const crop = cropRegion(page, { x: 0, y: 60, width: 200, height: 15 });
    expect(crop.height).toBeGreaterThan(15);
    expect(crop.height).toBeLessThanOrEqual(page.height);
    expect(crop.width).toBeGreaterThanOrEqual(200);
  });
});
