'use strict';

// The photo intake agent: parse, judge, self-heal, then hand the writer a short
// review. It is deliberately deterministic and cancellable, and it owns no
// Electron, no filesystem and no model runtime: the engine, the crop store, the
// judge and the vision reader are injected, which keeps the whole loop testable
// and keeps the temporary crop lifecycle in one `finally`.

const {
  cropRegion,
  detectLineBands,
  inkStats,
  joinRegionTexts,
  splitOcrText,
  alignTextToBands,
  MAX_REGIONS
} = require('./ocr-segment');
const { levelsNormalize, scale2x, unsharp } = require('./ocr-image');
const { VISION_PROMPT, VISION_DESCRIBE_PROMPT } = require('./ocr-utils');
const { photoReader: photoReaderCopy } = require('./copy');

const DEFAULT_ACCEPT_SCORE = 0.85;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_MAX_REPAIRS = 2;
const DEFAULT_MAX_ESCALATIONS = 2;
const IMPROVEMENT_MARGIN = 0.02;

class PhotoIntakeCancelled extends Error {
  constructor() {
    super('Photo reading was cancelled.');
    this.name = 'PhotoIntakeCancelled';
    this.code = 'OCR_CANCELLED';
  }
}

function clampScore(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.min(1, numeric));
}

/**
 * Cheap, model-independent reading check. It is used when the second-check
 * reader is not installed, and as the safety net if it stops answering. It
 * separates clean prose from blank or glyph-noise regions; it is not a
 * correctness oracle, and the trace says so.
 */
function structuralScore(text, stats) {
  const value = String(text == null ? '' : text).trim();
  const darkRatio = stats && Number.isFinite(stats.darkRatio) ? stats.darkRatio : 0;
  const inkedRows = stats && Number.isFinite(stats.inkedRows) ? stats.inkedRows : 0;
  if (!value) {
    return darkRatio > 0.01 ? 0.2 : 0;
  }
  const chars = Array.from(value);
  let printable = 0;
  let words = 0;
  for (const char of chars) {
    if (/[\p{L}\p{N}\p{P}\p{Zs}]/u.test(char)) printable += 1;
    if (/[\p{L}\p{N}]/u.test(char)) words += 1;
  }
  const printableRatio = printable / chars.length;
  const wordRatio = words / chars.length;
  const densityOk = darkRatio >= 0.005 && darkRatio <= 0.45 ? 1 : 0;
  const lengthOk = chars.length >= 2 ? 1 : 0.4;
  const rowsOk = inkedRows >= 2 ? 1 : 0;
  return Math.max(
    0,
    Math.min(
      1,
      0.3 * printableRatio +
        0.3 * wordRatio +
        0.2 * densityOk +
        0.1 * lengthOk +
        0.1 * rowsOk
    )
  );
}

// A region is a sketch candidate when it carries real ink but the reader could
// not turn it into words: either no text at all, or mostly symbols. It is offered
// as a separate caption, never spliced into the transcribed page.
function looksLikeSketch(region, stats) {
  if (!stats || stats.darkRatio <= 0.015 || stats.inkedRows < 2) return false;
  const chars = Array.from(String(region.text || '').trim());
  if (!chars.length) return true;
  let words = 0;
  for (const char of chars) {
    if (/[\p{L}\p{N}]/u.test(char)) words += 1;
  }
  return words / chars.length < 0.35;
}

function repairVariants(crop) {
  const normalized = levelsNormalize(crop);
  const variants = [{ label: 'levels', bitmap: normalized }];
  if (crop.height >= 40) {
    variants.push({
      label: 'levels-sharpen',
      bitmap: unsharp(normalized, { amount: 0.8 })
    });
  } else {
    variants.push({ label: 'upscale', bitmap: scale2x(normalized) });
  }
  return variants;
}

function shouldAdoptCandidate(candidateText, candidateScore, currentBest, acceptScore) {
  if (!(candidateScore > currentBest.score + IMPROVEMENT_MARGIN)) return false;
  if (candidateScore >= acceptScore) return true;
  // When both candidates remain low-confidence (< acceptScore), guard against
  // silently replacing a multi-word OCR passage with a truncated read or a
  // misaligned crop that pulled in surrounding lines.
  const baseLen = Array.from(String(currentBest.text || '').trim()).length;
  const nextLen = Array.from(String(candidateText || '').trim()).length;
  if (baseLen >= 20 && (nextLen < baseLen * 0.55 || nextLen > baseLen * 1.8)) {
    return false;
  }
  return true;
}

function buildTextAndOffsets(regions) {
  let text = '';
  let seen = false;
  for (const region of regions) {
    const value = String(region.text || '').trim();
    if (!value) {
      region.start = region.start == null ? text.length : region.start;
      region.end = region.start;
      continue;
    }
    if (seen) text += region.blankBefore ? '\n\n' : '\n';
    region.start = text.length;
    text += value;
    region.end = text.length;
    seen = true;
  }
  return text;
}

/**
 * Run the closed loop for one page.
 *
 * @param {object} options
 * @param {string} options.imagePath        normalized page image the engine reads
 * @param {object} options.bitmap           { width, height, data } of that image
 * @param {object} options.engine           { recognize, readWith }
 * @param {object} [options.cropStore]      { write(bitmap, label), removeAll() }
 * @param {object} [options.judge]          MiniCPM-OCR Jev client, when installed
 * @param {object} [options.vision]         { available, read({ imagePath, prompt }) }
 * @param {function} [options.toDataUrl]    (bitmap) => png data URL for the judge
 * @param {function} [options.onProgress]   ({ stage, regionIndex, regionsTotal, message })
 * @param {AbortSignal} [options.signal]
 * @param {string} [options.requestId]
 */
async function runPhotoIntake({
  imagePath,
  bitmap,
  engine,
  cropStore = null,
  judge = null,
  vision = null,
  toDataUrl = () => '',
  onProgress = () => {},
  signal = null,
  requestId = 'photo-intake',
  acceptScore = DEFAULT_ACCEPT_SCORE,
  maxRegions = MAX_REGIONS,
  maxRetries = DEFAULT_MAX_RETRIES,
  maxRepairs = DEFAULT_MAX_REPAIRS,
  maxEscalations = DEFAULT_MAX_ESCALATIONS
} = {}) {
  if (!imagePath || typeof imagePath !== 'string') {
    throw new Error('A page image path is required.');
  }
  if (!bitmap || !Number.isFinite(bitmap.width) || !Number.isFinite(bitmap.height)) {
    throw new Error('A page bitmap is required.');
  }
  if (!engine || typeof engine.recognize !== 'function') {
    throw new Error('A photo reader is required.');
  }

  const startedAt = Date.now();
  const notes = [];
  const stages = [];
  const assertLive = () => {
    if (signal && signal.aborted) throw new PhotoIntakeCancelled();
  };
  const progress = (stage, message, extra = {}) => {
    try {
      onProgress({ stage, message, requestId, ...extra });
    } catch {
      // Progress reporting must never break a read.
    }
  };
  const visionReady = Boolean(vision && vision.available);
  const judgeUsable = Boolean(judge && typeof judge.score === 'function');
  let judgeSource = judgeUsable ? 'jev' : 'structural';
  let judgeFailed = false;
  let repairsUsed = 0;
  let escalationsUsed = 0;
  const cleanup = async () => {
    if (cropStore && typeof cropStore.removeAll === 'function') {
      try {
        await cropStore.removeAll();
      } catch {
        // Cleanup is best effort; the caller also sweeps its temp set.
      }
    }
  };

  try {
    // Stage 1 — fast parse of the whole page.
    progress('parse', photoReaderCopy.progress.reading);
    const parsed = await engine.recognize({
      imagePath,
      requestId,
      emptyAllowed: visionReady
    });
    const ocrText = String(parsed && parsed.text ? parsed.text : '').trim();
    const backend = parsed && parsed.backend ? parsed.backend : 'cpu';
    const fallback = Boolean(parsed && parsed.fallback);
    stages.push({
      id: 'parse',
      label: 'Read the page',
      detail: `${ocrText ? Array.from(ocrText).length : 0} characters · ${backend}`
    });

    const lines = splitOcrText(ocrText);
    let bands = [];
    try {
      bands = detectLineBands(bitmap);
    } catch {
      bands = [];
    }
    if (!ocrText && !bands.length) {
      const emptyError = new Error(
        'No readable text was found. Try a clearer photo or type the page yourself.'
      );
      emptyError.code = 'OCR_EMPTY';
      throw emptyError;
    }
    const aligned = alignTextToBands(lines, bands, {
      width: bitmap.width,
      height: bitmap.height,
      maxRegions
    });
    const regions = aligned.map((region, index) => ({
      index,
      text: region.text,
      blankBefore: region.blankBefore,
      box: region.box,
      source: 'ocr',
      confidence: null,
      status: 'pending',
      attempts: [],
      start: null,
      end: null,
      cropDataUrl: null,
      visualNote: null
    }));

    // The loop needs either a real judge or a vision reader; with neither, the
    // page is returned as the plain single read and the notes say why.
    function driverWillJudge() {
      return judgeUsable || visionReady;
    }

    if (!judgeUsable) {
      notes.push(photoReaderCopy.notes.validationMissing);
    }
    if (!visionReady) {
      notes.push(photoReaderCopy.notes.visionMissing);
    }

    if (!driverWillJudge()) {
      stages.push({
        id: 'judge',
        label: 'Checked each passage',
        detail: 'Skipped · no verification reader installed'
      });
      const text = ocrText;
      return finish({
        text,
        regions: [],
        stages,
        notes,
        backend,
        fallback,
        judge: 'none',
        summary: { verified: 0, repaired: 0, needsReview: 0, visualNotes: 0, total: 0 }
      });
    }

    const scoreOf = async (text, crop, stats) => {
      assertLive();
      if (judgeSource === 'jev' && String(text == null ? '' : text).trim()) {
        let imageDataUrl = '';
        try {
          imageDataUrl = toDataUrl(crop);
        } catch {
          imageDataUrl = '';
        }
        if (imageDataUrl) {
          try {
            const result = await judge.score({
              imageDataUrl,
              text,
              width: crop.width,
              height: crop.height
            });
            const score = clampScore(result && result.score);
            if (score !== null) return { score, source: 'jev' };
            throw new Error('unusable answer');
          } catch (error) {
            if (error && error.code === 'OCR_CANCELLED') throw error;
            judgeFailed = true;
            judgeSource = 'structural';
            notes.push(photoReaderCopy.notes.validationUnavailable);
          }
        }
      }
      return { score: structuralScore(text, stats), source: 'structural' };
    };

    const readCandidate = async (crop, label) => {
      assertLive();
      if (!cropStore || typeof cropStore.write !== 'function') return null;
      const cropPath = await cropStore.write(crop, label);
      if (!cropPath) return null;
      const result = await engine.recognize({ imagePath: cropPath, requestId });
      return String(result && result.text ? result.text : '').trim();
    };

    // Stage 2 — judge every region.
    progress('judge', photoReaderCopy.progress.checking, {
      regionIndex: 0,
      regionsTotal: regions.length
    });
    let judged = 0;
    for (const region of regions) {
      assertLive();
      judged += 1;
      progress('judge', photoReaderCopy.progress.checking, {
        regionIndex: judged,
        regionsTotal: regions.length
      });
      const crop = cropRegion(bitmap, region.box);
      let stats = null;
      try {
        stats = inkStats(bitmap, region.box);
      } catch {
        stats = null;
      }
      const verdict = await scoreOf(region.text, crop, stats);
      region.confidence = verdict.score;
      region.attempts.push({ source: verdict.source, score: verdict.score, label: 'original' });

      if (looksLikeSketch(region, stats)) {
        if (visionReady && escalationsUsed < maxEscalations) {
          escalationsUsed += 1;
          progress('escalate', photoReaderCopy.progress.escalating, {
            regionIndex: region.index,
            regionsTotal: regions.length
          });
          try {
            const cropPath = await cropStore.write(crop, `sketch-${region.index}`);
            const description = await vision.read({
              imagePath: cropPath,
              prompt: VISION_DESCRIBE_PROMPT
            });
            const note = String(description || '').trim();
            if (note) {
              region.visualNote = Array.from(note).slice(0, 240).join('');
              region.status = 'visual';
              // A caption must never stand in for words that were never read.
              region.text = '';
            }
          } catch (error) {
            if (error && error.code === 'OCR_CANCELLED') throw error;
          }
        }
        if (region.status !== 'visual') region.status = 'needs-review';
        if (region.status === 'needs-review') {
          region.cropDataUrl = safeDataUrl(toDataUrl, crop);
        }
        continue;
      }

      if (verdict.score >= acceptScore) {
        region.status = 'verified';
        continue;
      }

      let best = { text: region.text, score: verdict.score, source: 'ocr' };

      // Stage 3a — repair and re-read the crop, within a page-wide budget.
      if (repairsUsed < maxRepairs) {
        const variants = repairVariants(crop);
        let retries = 0;
        for (const variant of variants) {
          if (retries >= maxRetries || repairsUsed >= maxRepairs) break;
          retries += 1;
          repairsUsed += 1;
          progress('repair', photoReaderCopy.progress.repairing, {
            regionIndex: region.index,
            regionsTotal: regions.length
          });
          try {
            const candidate = await readCandidate(variant.bitmap, `repair-${region.index}-${variant.label}`);
            if (candidate) {
              const score = await scoreOf(candidate, variant.bitmap, stats);
              region.attempts.push({
                source: score.source,
                score: score.score,
                label: variant.label
              });
              if (shouldAdoptCandidate(candidate, score.score, best, acceptScore)) {
                best = { text: candidate, score: score.score, source: 'repaired' };
              }
            }
          } catch (error) {
            if (error && (error.code === 'OCR_CANCELLED' || error.code === 'PHOTO_INTAKE_CANCELLED')) {
              throw error;
            }
            // A repair read that fails simply leaves the original candidate.
          }
          if (best.score >= acceptScore) break;
        }
      }

      // Stage 3b — escalate this one crop to MiniCPM-V 4.7 vision.
      if (best.score < acceptScore && visionReady && escalationsUsed < maxEscalations) {
        escalationsUsed += 1;
        progress('escalate', photoReaderCopy.progress.escalating, {
          regionIndex: region.index,
          regionsTotal: regions.length
        });
        try {
          const cropPath = await cropStore.write(crop, `escalate-${region.index}`);
          const candidate = String(
            (await vision.read({
              imagePath: cropPath,
              prompt: VISION_PROMPT
            })) || ''
          ).trim();
          if (candidate) {
            const score = await scoreOf(candidate, crop, stats);
            region.attempts.push({ source: score.source, score: score.score, label: 'vision' });
            if (shouldAdoptCandidate(candidate, score.score, best, acceptScore)) {
              best = { text: candidate, score: score.score, source: 'vision' };
            }
          }
        } catch (error) {
          if (error && error.code === 'OCR_CANCELLED') throw error;
        }
      }

      region.text = best.text;
      region.confidence = best.score;
      region.source = best.source;
      region.status = best.score >= acceptScore ? 'healed' : 'needs-review';
      if (region.status === 'needs-review') {
        region.cropDataUrl = safeDataUrl(toDataUrl, crop);
      }
    }

    stages.push({
      id: 'judge',
      label: 'Checked each passage',
      detail: `${regions.length} ${regions.length === 1 ? 'passage' : 'passages'} · ${judgeSource === 'jev' ? 'second-check reader' : 'structural check'}`
    });
    const repairedCandidates = regions.filter(
      (region) => region.source === 'repaired' || region.source === 'vision'
    ).length;
    const healedCount = regions.filter((region) => region.status === 'healed').length;
    if (healedCount > 0) {
      stages.push({
        id: 'heal',
        label: 'Repaired doubtful lines',
        detail: `${healedCount} re-read ${healedCount === 1 ? 'line' : 'lines'}`
      });
    }
    if (judgeFailed) {
      stages.push({
        id: 'judge-fallback',
        label: 'Checked the rest structurally',
        detail: 'the second-check reader stopped answering'
      });
    }

    progress('finish', photoReaderCopy.progress.finishing);
    const text = buildTextAndOffsets(regions);
    return finish({
      text,
      regions,
      stages,
      notes,
      backend: fallback && backend === 'cpu' ? 'cpu' : backend,
      fallback,
      judge: judgeSource,
      summary: {
        verified: regions.filter((region) => region.status === 'verified').length,
        repaired: healedCount,
        needsReview: regions.filter((region) => region.status === 'needs-review').length,
        visualNotes: regions.filter((region) => region.status === 'visual').length,
        total: regions.length,
        repairedCandidates
      }
    });
  } finally {
    await cleanup();
  }

  function finish({
    text,
    regions,
    stages: stageList,
    notes: noteList,
    backend,
    fallback,
    judge: judgeKind,
    summary
  }) {
    const trace = {
      judge: judgeKind,
      backend,
      fallback,
      stages: stageList,
      regions: (regions || []).map((region) => ({
        index: region.index,
        status: region.status,
        score: region.confidence,
        source: region.source,
        attempts: region.attempts.map((attempt) => ({
          label: attempt.label,
          source: attempt.source,
          score: attempt.score
        }))
      }))
    };
    return {
      text: text || '',
      regions: regions || [],
      summary,
      trace,
      notes: [...new Set(noteList)],
      backend,
      fallback,
      durationMs: Date.now() - startedAt
    };
  }
}

function safeDataUrl(toDataUrl, crop) {
  try {
    const url = toDataUrl(crop);
    return typeof url === 'string' && url.startsWith('data:image/') ? url : null;
  } catch {
    return null;
  }
}

module.exports = {
  DEFAULT_ACCEPT_SCORE,
  DEFAULT_MAX_RETRIES,
  DEFAULT_MAX_REPAIRS,
  DEFAULT_MAX_ESCALATIONS,
  IMPROVEMENT_MARGIN,
  PhotoIntakeCancelled,
  structuralScore,
  looksLikeSketch,
  repairVariants,
  buildTextAndOffsets,
  joinRegionTexts,
  runPhotoIntake
};
