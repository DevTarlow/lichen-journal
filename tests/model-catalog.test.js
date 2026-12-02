import { describe, expect, it } from 'vitest';
import {
  COMPANION_MODEL,
  OCR_MODEL,
  OCR_PROJECTOR,
  VISION_PROJECTOR,
  JEV_MODEL,
  JEV_PROJECTOR,
  DOWNLOADABLE_MODELS,
  MODEL_BY_ID
} from '../src/main/model-catalog.js';

describe('pinned model catalog', () => {
  it('pins every asset to an https Hugging Face revision with size and hash', () => {
    for (const asset of DOWNLOADABLE_MODELS) {
      expect(asset.url).toMatch(
        /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\//
      );
      expect(asset.url.endsWith('?download=true')).toBe(true);
      expect(Number.isInteger(asset.bytes)).toBe(true);
      expect(asset.bytes).toBeGreaterThan(0);
      // A byte cap keeps a mis-pinned URL from filling the disk.
      expect(asset.bytes).toBeLessThan(4 * 1024 ** 3);
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(asset.file.endsWith('.gguf')).toBe(true);
      expect(asset.label.trim()).not.toBe('');
    }
  });

  it('keeps ids and local file names unique', () => {
    expect(new Set(DOWNLOADABLE_MODELS.map((asset) => asset.id)).size).toBe(
      DOWNLOADABLE_MODELS.length
    );
    expect(new Set(DOWNLOADABLE_MODELS.map((asset) => asset.file)).size).toBe(
      DOWNLOADABLE_MODELS.length
    );
    expect(Object.keys(MODEL_BY_ID)).toHaveLength(DOWNLOADABLE_MODELS.length);
  });

  it('keeps the first-run assets required and the extras optional', () => {
    expect(DOWNLOADABLE_MODELS.filter((asset) => !asset.optional).map((asset) => asset.id)).toEqual([
      'companion',
      'ocrModel',
      'ocrProjector'
    ]);
    expect(JEV_MODEL.optional).toBe(true);
    expect(JEV_PROJECTOR.optional).toBe(true);
    expect(VISION_PROJECTOR.optional).toBe(true);
    expect(JEV_MODEL.bytes).toBe(1274405248);
    expect(JEV_PROJECTOR.bytes).toBe(671372416);
    expect(VISION_PROJECTOR.bytes).toBe(901033888);
  });

  it('never lets the two projectors share a local file name', () => {
    // MiniCPM-V 4.7 publishes its projector as mmproj-model-f16-4x.gguf, the
    // same name as the OCR projector. The stored name must differ.
    expect(VISION_PROJECTOR.file).not.toBe(OCR_PROJECTOR.file);
    expect(VISION_PROJECTOR.url).toContain('MiniCPM-V-4.7-1B-gguf');
    expect(COMPANION_MODEL.file).toBe('MiniCPM-V-4_7-1B-Q4_K_M.gguf');
    expect(OCR_MODEL.file).toBe('MiniCPM-OCR-1_0-Q4_K_M.gguf');
  });
});
