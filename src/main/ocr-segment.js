'use strict';

// Page segmentation for the photo intake agent. The photo reader returns text
// without coordinates, so the page image supplies the geometry: a horizontal
// projection finds text lines, those lines are grouped into paragraphs, and the
// cleaned reader output is aligned to them deterministically. Nothing here
// touches the model or the filesystem.

const { assertBitmap, cropWithMargin, luminanceHistogram } = require('./ocr-image');

const MAX_REGIONS = 12;
const MIN_BAND_HEIGHT = 2;
const MIN_INK_RATIO = 0.004;

function otsuThreshold(histogram) {
  let total = 0;
  let weightedSum = 0;
  for (let value = 0; value < histogram.length; value += 1) {
    total += histogram[value];
    weightedSum += value * histogram[value];
  }
  if (!total) return 128;
  let backgroundWeight = 0;
  let backgroundSum = 0;
  let best = 128;
  let bestVariance = -1;
  for (let value = 0; value < histogram.length; value += 1) {
    backgroundWeight += histogram[value];
    if (!backgroundWeight) continue;
    const foregroundWeight = total - backgroundWeight;
    if (!foregroundWeight) break;
    backgroundSum += value * histogram[value];
    const backgroundMean = backgroundSum / backgroundWeight;
    const foregroundMean = (weightedSum - backgroundSum) / foregroundWeight;
    const between =
      backgroundWeight * foregroundWeight * (backgroundMean - foregroundMean) ** 2;
    if (between > bestVariance) {
      bestVariance = between;
      best = value;
    }
  }
  return best;
}

function rowInkCounts(bitmap, threshold) {
  const { width, height, data } = assertBitmap(bitmap);
  const counts = new Uint32Array(height);
  for (let y = 0; y < height; y += 1) {
    let dark = 0;
    let index = y * width * 4;
    for (let x = 0; x < width; x += 1, index += 4) {
      const value = (data[index] + data[index + 1] + data[index + 2]) / 3;
      if (value <= threshold) dark += 1;
    }
    counts[y] = dark;
  }
  return counts;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Rows where enough ink appears become bands. Very short runs are noise, and
// runs separated by less than half a line height belong to the same line.
function detectLineBands(bitmap, options = {}) {
  const source = assertBitmap(bitmap);
  const threshold = Number.isFinite(options.threshold)
    ? options.threshold
    : otsuThreshold(luminanceHistogram(source));
  const counts = rowInkCounts(source, threshold);
  const minInk = Math.max(
    2,
    Math.ceil(source.width * (Number(options.minInkRatio) || MIN_INK_RATIO))
  );

  const runs = [];
  let start = -1;
  for (let y = 0; y < counts.length; y += 1) {
    const inked = counts[y] >= minInk;
    if (inked && start === -1) start = y;
    if (!inked && start !== -1) {
      runs.push({ top: start, bottom: y - 1, height: y - start });
      start = -1;
    }
  }
  if (start !== -1) {
    runs.push({ top: start, bottom: counts.length - 1, height: counts.length - start });
  }

  const tallRuns = runs.filter((run) => run.height >= MIN_BAND_HEIGHT);
  if (!tallRuns.length) return [];
  const mergeGap = Math.max(
    2,
    Math.floor(median(tallRuns.map((run) => run.height)) * 0.5)
  );

  const bands = [];
  for (const run of tallRuns) {
    const previous = bands[bands.length - 1];
    if (previous && run.top - previous.bottom - 1 <= mergeGap) {
      previous.bottom = run.bottom;
      previous.height = previous.bottom - previous.top + 1;
      continue;
    }
    bands.push({ ...run });
  }
  return bands.map((band) => ({ ...band, threshold }));
}

// Consecutive lines separated by a noticeably larger gap start a new paragraph.
function groupBandsIntoParagraphs(bands, options = {}) {
  const safeBands = Array.isArray(bands) ? bands : [];
  if (!safeBands.length) return [];
  const gaps = [];
  for (let index = 1; index < safeBands.length; index += 1) {
    gaps.push(safeBands[index].top - safeBands[index - 1].bottom - 1);
  }
  const positiveGaps = gaps.filter((gap) => gap > 0);
  const medianGap = median(positiveGaps);
  const medianHeight = median(safeBands.map((band) => band.height));
  const gapRatio = Number(options.gapRatio) || 1.35;
  const breakGap = Math.max(medianGap * gapRatio, medianHeight * 0.9);

  const paragraphs = [];
  let current = [safeBands[0]];
  for (let index = 1; index < safeBands.length; index += 1) {
    if (safeBands[index].top - safeBands[index - 1].bottom - 1 > breakGap) {
      paragraphs.push(current);
      current = [safeBands[index]];
    } else {
      current.push(safeBands[index]);
    }
  }
  paragraphs.push(current);
  return paragraphs;
}

// Split cleaned reader output into lines while remembering paragraph breaks,
// so joining the regions later keeps the writer's spacing.
function splitOcrText(text) {
  const lines = [];
  let blank = false;
  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) {
      blank = true;
      continue;
    }
    lines.push({ text: trimmed, blankBefore: blank && lines.length > 0 });
    blank = false;
  }
  return lines;
}

// Even split of `total` items into `groups` contiguous, non-empty ranges.
function partitionRanges(total, groups) {
  const count = Math.max(1, Math.min(groups, total));
  const ranges = [];
  for (let index = 0; index < count; index += 1) {
    ranges.push([Math.floor((index * total) / count), Math.floor(((index + 1) * total) / count)]);
  }
  return ranges;
}

function mergeConsecutive(lines, size) {
  const step = Math.max(1, size);
  const merged = [];
  for (let index = 0; index < lines.length; index += step) {
    const chunk = lines.slice(index, index + step);
    merged.push({
      text: chunk.map((line) => line.text).join('\n'),
      blankBefore: chunk[0].blankBefore
    });
  }
  return merged;
}

function unionBox(bands, width) {
  const first = bands[0];
  const last = bands[bands.length - 1];
  return {
    x: 0,
    y: first.top,
    width,
    height: Math.max(1, last.bottom - first.top + 1)
  };
}

/**
 * Align reader lines to detected bands. Rules, in order:
 * - no bands: one region covering the whole page
 * - equal counts: one region per line
 * - more bands than lines: bands are grouped under their line
 * - more lines than bands: lines are grouped under their band
 * - too many lines: adjacent lines are merged so the region count stays bounded
 * The full page width is kept in every box so the reader still sees the margin.
 */
function alignTextToBands(lines, bands, options = {}) {
  const source = Array.isArray(lines) ? lines.filter((line) => line && line.text) : [];
  const safeBands = Array.isArray(bands) ? bands : [];
  const width = Math.max(1, Math.trunc(Number(options.width) || 0));
  const height = Math.max(1, Math.trunc(Number(options.height) || 0));
  const maxRegions = Math.max(1, Math.trunc(Number(options.maxRegions) || MAX_REGIONS));

  let groups = source;
  if (groups.length > maxRegions) {
    groups = mergeConsecutive(groups, Math.ceil(groups.length / maxRegions));
  }

  if (!groups.length) {
    if (safeBands.length) {
      const grouped = groupBandsIntoParagraphs(safeBands).slice(0, maxRegions);
      return grouped.map((bandGroup, index) => ({
        index,
        text: '',
        blankBefore: index > 0,
        box: unionBox(bandGroup, width)
      }));
    }
    return [{ index: 0, text: '', blankBefore: true, box: { x: 0, y: 0, width, height } }];
  }
  if (!safeBands.length) {
    return [
      {
        index: 0,
        text: groups.map((line) => line.text).join('\n'),
        blankBefore: groups[0].blankBefore,
        box: { x: 0, y: 0, width, height }
      }
    ];
  }

  if (safeBands.length === groups.length) {
    return groups.map((line, index) => ({
      index,
      text: line.text,
      blankBefore: line.blankBefore,
      box: unionBox([safeBands[index]], width)
    }));
  }

  if (safeBands.length > groups.length) {
    // If there are more bands than read lines, check whether an extra band is
    // much taller than normal text lines (e.g. a margin sketch or doodle that
    // OCR skipped) and keep it as its own text-less region.
    const medianHeight = median(safeBands.map((band) => band.height));
    const sketchMinHeight = Math.max(40, Math.round(medianHeight * 2.4));
    const extraCount = safeBands.length - groups.length;
    const sketchIndices = new Set();
    for (let index = 0; index < safeBands.length && sketchIndices.size < extraCount; index += 1) {
      if (safeBands[index].height >= sketchMinHeight) {
        sketchIndices.add(index);
      }
    }
    if (sketchIndices.size > 0) {
      const textBands = safeBands.filter((_, index) => !sketchIndices.has(index));
      const textRanges = partitionRanges(textBands.length, groups.length);
      const bandToRegion = new Map();
      groups.forEach((line, groupIndex) => {
        const [from, to] = textRanges[groupIndex];
        const slice = textBands.slice(from, to);
        bandToRegion.set(slice[0], {
          text: line.text,
          blankBefore: line.blankBefore,
          box: unionBox(slice, width)
        });
      });
      const combined = [];
      for (let index = 0; index < safeBands.length; index += 1) {
        const band = safeBands[index];
        if (sketchIndices.has(index)) {
          combined.push({
            index: combined.length,
            text: '',
            blankBefore: combined.length > 0,
            box: unionBox([band], width)
          });
        } else if (bandToRegion.has(band)) {
          const item = bandToRegion.get(band);
          combined.push({ index: combined.length, ...item });
        }
      }
      return combined;
    }

    const ranges = partitionRanges(safeBands.length, groups.length);
    return groups.map((line, index) => {
      const [from, to] = ranges[index];
      return {
        index,
        text: line.text,
        blankBefore: line.blankBefore,
        box: unionBox(safeBands.slice(from, to), width)
      };
    });
  }

  if (safeBands.length > 1) {
    // When horizontal projection collapses most of a photo into one giant band
    // while picking up small edge/ribbon artifacts elsewhere, splitting OCR
    // lines equally across those bands misaligns text onto non-text strips.
    // Fall back cleanly to one whole-page region instead of corrupting alignment.
    const totalBandHeight = safeBands.reduce((sum, band) => sum + band.height, 0);
    const maxBandHeight = Math.max(...safeBands.map((band) => band.height));
    if (
      height > 0 &&
      maxBandHeight >= height * 0.5 &&
      totalBandHeight > 0 &&
      maxBandHeight / totalBandHeight > 0.65
    ) {
      return [
        {
          index: 0,
          text: groups.map((line) => line.text).join('\n'),
          blankBefore: groups[0].blankBefore,
          box: { x: 0, y: 0, width, height }
        }
      ];
    }
  }

  const ranges = partitionRanges(groups.length, safeBands.length);
  return safeBands.map((band, index) => {
    const [from, to] = ranges[index];
    const part = groups.slice(from, to);
    return {
      index,
      text: part.map((line) => line.text).join('\n'),
      blankBefore: part[0] ? part[0].blankBefore : false,
      box: unionBox([band], width)
    };
  });
}

function joinRegionTexts(regions) {
  const parts = [];
  let seen = false;
  for (const region of Array.isArray(regions) ? regions : []) {
    const text = String(region && region.text ? region.text : '').trim();
    if (!text) continue;
    if (seen) parts.push(region.blankBefore ? '\n\n' : '\n');
    parts.push(text);
    seen = true;
  }
  return parts.join('');
}

function inkStats(bitmap, box, options = {}) {
  const cropped = cropWithMargin(bitmap, box, {});
  const threshold = Number.isFinite(options.threshold)
    ? options.threshold
    : otsuThreshold(luminanceHistogram(cropped));
  const counts = rowInkCounts(cropped, threshold);
  let dark = 0;
  for (const count of counts) dark += count;
  const pixels = cropped.width * cropped.height;
  return {
    width: cropped.width,
    height: cropped.height,
    darkRatio: pixels ? dark / pixels : 0,
    inkedRows: counts.reduce((total, count) => total + (count > 0 ? 1 : 0), 0),
    threshold
  };
}

function cropRegion(bitmap, box, options = {}) {
  return cropWithMargin(bitmap, box, {
    marginX: options.marginX === undefined ? Math.round((box.width || 0) * 0.02) : options.marginX,
    marginY: options.marginY === undefined ? Math.max(4, Math.round((box.height || 0) * 0.35)) : options.marginY
  });
}

module.exports = {
  MAX_REGIONS,
  MIN_BAND_HEIGHT,
  MIN_INK_RATIO,
  otsuThreshold,
  rowInkCounts,
  median,
  detectLineBands,
  groupBandsIntoParagraphs,
  splitOcrText,
  partitionRanges,
  alignTextToBands,
  joinRegionTexts,
  inkStats,
  cropRegion
};
