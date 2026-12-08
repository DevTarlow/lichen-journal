import { describe, expect, it } from 'vitest';
import {
  PhotoIntakeCancelled,
  buildTextAndOffsets,
  looksLikeSketch,
  repairVariants,
  runPhotoIntake,
  structuralScore
} from '../src/main/ocr-agent.js';

const PAGE = '/tmp/page.png';

function pageBitmap(width, height, bands) {
  const data = Buffer.alloc(width * height * 4, 255);
  for (const band of bands) {
    for (let y = band.top; y <= band.bottom; y += 1) {
      for (let x = band.left ?? 0; x < (band.right ?? width); x += 1) {
        if (x % 4 !== 0) continue; // thin strokes, not a solid block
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

const BANDS = [
  { top: 20, bottom: 34 },
  { top: 70, bottom: 84 },
  { top: 120, bottom: 134 },
  { top: 170, bottom: 184 }
];

function makePage(text, bands = BANDS) {
  return {
    bitmap: pageBitmap(220, 320, bands),
    text
  };
}

function makeEngine({ text, cropResults = [], visionResults = [] }) {
  const calls = [];
  const crops = [...cropResults];
  const visions = [...visionResults];
  return {
    calls,
    async recognize({ imagePath }) {
      calls.push(imagePath);
      if (imagePath === PAGE) return { text, backend: 'cpu' };
      return { text: crops.shift() ?? '' };
    },
    async readWith({ imagePath }) {
      calls.push(`vision:${imagePath}`);
      return visions.shift() ?? '';
    }
  };
}

function makeJudge(scores) {
  const calls = [];
  return {
    calls,
    async score({ text }) {
      calls.push(text);
      const value = typeof scores === 'function' ? scores(text) : scores[text];
      if (value instanceof Error) throw value;
      return { score: value === undefined ? 0.5 : value };
    }
  };
}

function makeVision(results = []) {
  const calls = [];
  const queue = [...results];
  return {
    available: true,
    calls,
    async read({ imagePath, prompt }) {
      calls.push({ imagePath, prompt });
      return queue.shift() ?? '';
    }
  };
}

function makeCropStore() {
  let count = 0;
  return {
    written: [],
    cleaned: 0,
    async write(bitmap, label) {
      const filePath = `/tmp/crop-${(count += 1)}.png`;
      this.written.push({ filePath, label, width: bitmap.width, height: bitmap.height });
      return filePath;
    },
    async removeAll() {
      this.cleaned += 1;
    }
  };
}

function dataUrl(bitmap) {
  return `data:image/png;base64,${bitmap.width}x${bitmap.height}`;
}

async function run({ page, engine, judge = null, vision = null, cropStore = makeCropStore(), options = {} }) {
  return runPhotoIntake({
    imagePath: PAGE,
    bitmap: page.bitmap,
    engine,
    judge,
    vision,
    cropStore,
    toDataUrl: dataUrl,
    ...options
  });
}

describe('structural reading check', () => {
  it('scores clean prose above the threshold and symbol noise below it', () => {
    const stats = { darkRatio: 0.15, inkedRows: 14 };
    expect(structuralScore('The river after rain.', stats)).toBeGreaterThanOrEqual(0.85);
    expect(structuralScore('~~ ~| /\\', stats)).toBeLessThan(0.85);
    expect(structuralScore('', { darkRatio: 0.2, inkedRows: 10 })).toBe(0.2);
    expect(structuralScore('', { darkRatio: 0, inkedRows: 0 })).toBe(0);
  });

  it('treats an inked region without words as a sketch candidate', () => {
    const stats = { darkRatio: 0.2, inkedRows: 12 };
    expect(looksLikeSketch({ text: '' }, stats)).toBe(true);
    expect(looksLikeSketch({ text: '~~ |/' }, stats)).toBe(true);
    expect(looksLikeSketch({ text: 'The river' }, stats)).toBe(false);
    expect(looksLikeSketch({ text: '' }, { darkRatio: 0, inkedRows: 0 })).toBe(false);
  });
});

describe('photo intake loop', () => {
  it('verifies every passage when the judge is happy', async () => {
    const page = makePage('one\ntwo\nthree\nfour');
    const engine = makeEngine({ text: page.text });
    const judge = makeJudge({
      one: 0.96,
      two: 0.95,
      three: 0.94,
      four: 0.93
    });
    const cropStore = makeCropStore();

    const result = await run({ page, engine, judge, cropStore });

    expect(result.text).toBe('one\ntwo\nthree\nfour');
    expect(result.summary).toMatchObject({ verified: 4, repaired: 0, needsReview: 0, total: 4 });
    expect(result.trace.judge).toBe('jev');
    expect(result.regions[0]).toMatchObject({ status: 'verified', start: 0, end: 3 });
    expect(result.regions[1]).toMatchObject({ status: 'verified', start: 4, end: 7 });
    expect(engine.calls).toEqual([PAGE]);
    expect(cropStore.written).toEqual([]);
    expect(cropStore.cleaned).toBe(1);
  });

  it('repairs a doubtful line and keeps the better candidate', async () => {
    const page = makePage('one\ntwo\nthree\nfour');
    const engine = makeEngine({ text: page.text, cropResults: ['one fixed'] });
    const judge = makeJudge({
      one: 0.4,
      'one fixed': 0.92,
      two: 0.95,
      three: 0.95,
      four: 0.95
    });
    const cropStore = makeCropStore();

    const result = await run({ page, engine, judge, cropStore });

    expect(result.regions[0]).toMatchObject({
      text: 'one fixed',
      status: 'healed',
      source: 'repaired'
    });
    expect(result.regions[0].attempts).toHaveLength(2);
    expect(result.summary).toMatchObject({ verified: 3, repaired: 1 });
    expect(result.text).toBe('one fixed\ntwo\nthree\nfour');
    expect(cropStore.written).toHaveLength(1);
    expect(cropStore.cleaned).toBe(1);
  });

  it('escalates a still-doubtful line to page vision', async () => {
    const page = makePage('one\ntwo');
    const engine = makeEngine({ text: page.text, cropResults: ['still bad'] });
    const judge = makeJudge({
      one: 0.3,
      'still bad': 0.5,
      'one from vision': 0.93,
      two: 0.95
    });
    const vision = makeVision(['one from vision']);
    const cropStore = makeCropStore();

    const result = await run({ page, engine, judge, vision, cropStore });

    expect(result.regions[0]).toMatchObject({
      status: 'healed',
      source: 'vision',
      text: 'one from vision'
    });
    expect(vision.calls).toHaveLength(1);
    expect(vision.calls[0].prompt).toContain('exactly as written');
    expect(result.trace.stages.map((stage) => stage.id)).toContain('heal');
  });

  it('flags a line for the writer when no repair works', async () => {
    const page = makePage('one\ntwo');
    const engine = makeEngine({ text: page.text, cropResults: ['no better'] });
    const judge = makeJudge({
      one: 0.2,
      'no better': 0.3,
      two: 0.95
    });
    const vision = makeVision(['']);
    const cropStore = makeCropStore();

    const result = await run({ page, engine, judge, vision, cropStore });

    expect(result.regions[0]).toMatchObject({ status: 'needs-review', text: 'no better' });
    expect(result.regions[0].cropDataUrl).toMatch(/^data:image\/png/);
    expect(result.summary.needsReview).toBe(1);
    expect(result.notes.join(' ')).not.toContain('could not start');
  });

  it('keeps source as ocr and protects multi-word passages from low-confidence truncation or expansion', async () => {
    const original = 'Life feels odd these days. I feel as though I am not living.';
    const page = makePage(original, [{ top: 20, bottom: 180 }]);
    const truncated = 'Life feels odd.';
    const expanded = `${original} ${original} ${original}`;
    const engine = makeEngine({ text: page.text, cropResults: [truncated] });
    const judge = makeJudge({
      [original]: 0.02,
      [truncated]: 0.12,
      [expanded]: 0.25
    });
    const vision = makeVision([expanded]);
    const cropStore = makeCropStore();

    const result = await run({ page, engine, judge, vision, cropStore });

    expect(result.regions[0]).toMatchObject({
      status: 'needs-review',
      source: 'ocr',
      text: original
    });
    expect(result.text).toBe(original);
  });

  it('offers a sketch as a caption instead of splicing it into the page', async () => {
    const page = makePage('one\n~~ ~|\nthree', [
      { top: 20, bottom: 34 },
      { top: 70, bottom: 110 },
      { top: 150, bottom: 164 }
    ]);
    const engine = makeEngine({ text: page.text });
    const judge = makeJudge({ one: 0.95, '~~ ~|': 0.95, three: 0.95 });
    const vision = makeVision(['A small leaf doodle.']);
    const cropStore = makeCropStore();

    const result = await run({ page, engine, judge, vision, cropStore });

    expect(result.regions[1].status).toBe('visual');
    expect(result.regions[1].visualNote).toBe('A small leaf doodle.');
    expect(result.regions[1].text).toBe('');
    expect(result.text).toBe('one\nthree');
    expect(result.summary.visualNotes).toBe(1);
  });

  it('describes a sketch-only page with vision without tripping Jev on empty text', async () => {
    const page = makePage('', [{ top: 60, bottom: 140 }]);
    const engine = makeEngine({ text: '' });
    const judge = makeJudge((candidate) => {
      if (!candidate.trim()) throw new Error('INVALID_TEXT');
      return 0.95;
    });
    const vision = makeVision(['A crescent moon above three small stars.']);
    const cropStore = makeCropStore();

    const result = await run({ page, engine, judge, vision, cropStore });

    expect(result.trace.judge).toBe('jev');
    expect(result.notes).toEqual([]);
    expect(result.regions[0].status).toBe('visual');
    expect(result.regions[0].visualNote).toBe('A crescent moon above three small stars.');
    expect(result.summary.visualNotes).toBe(1);
  });

  it('falls back to the structural check without a second-check reader', async () => {
    const page = makePage('one\n~~ ~|\nthree');
    const engine = makeEngine({ text: page.text, cropResults: ['three fixed'] });
    const parts = ['one', '~~ ~|', 'three'].join('\n');
    void parts;
    const vision = makeVision(['']);
    const cropStore = makeCropStore();

    const result = await run({
      page,
      engine,
      judge: null,
      vision,
      cropStore
    });

    expect(result.trace.judge).toBe('structural');
    expect(result.notes.join(' ')).toContain('Extra accuracy checking is not installed');
    expect(result.summary.total).toBe(3);
  });

  it('degrades to the structural check when the judge stops answering', async () => {
    const page = makePage('one\ntwo');
    const engine = makeEngine({ text: page.text });
    const judge = makeJudge(() => new Error('down'));
    const cropStore = makeCropStore();

    const result = await run({ page, engine, judge, cropStore });

    expect(result.trace.judge).toBe('structural');
    expect(result.notes.join(' ')).toContain('could not start');
    expect(result.regions).toHaveLength(2);
  });

  it('returns the plain single read when neither reader is installed', async () => {
    const page = makePage('one\ntwo');
    const engine = makeEngine({ text: page.text });
    const cropStore = makeCropStore();

    const result = await run({
      page,
      engine,
      judge: null,
      vision: null,
      cropStore
    });

    expect(result.text).toBe('one\ntwo');
    expect(result.regions).toEqual([]);
    expect(result.trace.judge).toBe('none');
    expect(result.summary.total).toBe(0);
    expect(result.notes).toHaveLength(2);
    expect(cropStore.cleaned).toBe(1);
  });

  it('uses one region when no line can be found', async () => {
    const blank = pageBitmap(120, 80, []);
    const engine = makeEngine({ text: 'a page without lines' });
    const judge = makeJudge({ 'a page without lines': 0.95 });

    const result = await run({
      page: { bitmap: blank, text: 'a page without lines' },
      engine,
      judge
    });

    expect(result.regions).toHaveLength(1);
    expect(result.regions[0].box).toEqual({ x: 0, y: 0, width: 120, height: 80 });
  });

  it('honours cancellation and still removes its temporary crops', async () => {
    const page = makePage('one\ntwo');
    const engine = makeEngine({ text: page.text });
    const judge = makeJudge({ one: 0.95, two: 0.95 });
    const cropStore = makeCropStore();
    const controller = new AbortController();
    controller.abort();

    await expect(
      run({
        page,
        engine,
        judge,
        cropStore,
        options: { signal: controller.signal }
      })
    ).rejects.toBeInstanceOf(PhotoIntakeCancelled);
    expect(cropStore.cleaned).toBe(1);
  });

  it('bounds repairs and escalations per page', async () => {
    const page = makePage('one\ntwo\nthree\nfour');
    const engine = makeEngine({
      text: page.text,
      cropResults: ['r1', 'r2', 'r3', 'r4']
    });
    const judge = makeJudge(() => 0.1);
    const vision = makeVision(['v1', 'v2', 'v3']);
    const cropStore = makeCropStore();

    const result = await run({
      page,
      engine,
      judge,
      vision,
      cropStore,
      options: { maxRepairs: 2, maxEscalations: 1 }
    });

    const repairReads = engine.calls.filter((call) => call !== PAGE).length;
    expect(repairReads).toBeLessThanOrEqual(2);
    expect(vision.calls.length).toBeLessThanOrEqual(1);
    expect(result.summary.needsReview).toBe(4);
  });
});

describe('repair variants and offsets', () => {
  it('builds a contrast variant plus a sharpen or upscale variant', () => {
    const bitmap = {
      width: 40,
      height: 60,
      data: Buffer.alloc(40 * 60 * 4, 200)
    };
    const variants = repairVariants(bitmap);
    expect(variants.map((variant) => variant.label)).toEqual(['levels', 'levels-sharpen']);
    const small = { width: 40, height: 20, data: Buffer.alloc(40 * 20 * 4, 200) };
    expect(repairVariants(small).map((variant) => variant.label)).toEqual([
      'levels',
      'upscale'
    ]);
  });

  it('computes offsets in the merged page text', () => {
    const regions = [
      { text: 'one', blankBefore: false },
      { text: '', blankBefore: false },
      { text: 'two', blankBefore: true },
      { text: 'three', blankBefore: false }
    ];
    const text = buildTextAndOffsets(regions);
    expect(text).toBe('one\n\ntwo\nthree');
    expect(regions[0]).toMatchObject({ start: 0, end: 3 });
    expect(regions[2]).toMatchObject({ start: 5, end: 8 });
    expect(regions[3]).toMatchObject({ start: 9, end: 14 });
  });
});
