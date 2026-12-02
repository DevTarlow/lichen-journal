'use strict';

const { model } = require('./copy');

// Pinned model artifacts. These weights are not redistributed with the app;
// they are downloaded once from Hugging Face and verified locally. The labels
// live in copy.js so the interface never shows product-internal wording.
const COMPANION_MODEL = Object.freeze({
  id: 'companion',
  label: model.labels.companion,
  file: 'MiniCPM-V-4_7-1B-Q4_K_M.gguf',
  bytes: 672003680,
  sha256: 'f18f594747e5317ab490cff9c06339c9cfb89acbe2f02ebc48a4e167bc23576d',
  url: 'https://huggingface.co/openbmb/MiniCPM-V-4.7-1B-gguf/resolve/e81247fa2eac0d99e43aeac55da199221959af15/MiniCPM-V-4_7-1B-Q4_K_M.gguf?download=true'
});

const OCR_MODEL = Object.freeze({
  id: 'ocrModel',
  label: model.labels.photoReader,
  file: 'MiniCPM-OCR-1_0-Q4_K_M.gguf',
  bytes: 529106816,
  sha256: 'c80a703400633f298cc2fddf6d493a541be36918c0801c0b1bf3f14c5703ce49',
  url: 'https://huggingface.co/openbmb/MiniCPM-OCR-1.0-gguf/resolve/0133ad8db635210441a55dcf421e25bfb9915142/MiniCPM-OCR-1_0-Q4_K_M.gguf?download=true'
});

const OCR_PROJECTOR = Object.freeze({
  id: 'ocrProjector',
  label: model.labels.photoReaderSupport,
  file: 'mmproj-model-f16-4x.gguf',
  bytes: 901017536,
  sha256: 'ceed82261b3b1380c3165f8b37c10117a50093be1362cbfeeb692fa036444682',
  url: 'https://huggingface.co/openbmb/MiniCPM-OCR-1.0-gguf/resolve/0133ad8db635210441a55dcf421e25bfb9915142/mmproj-model-f16-4x.gguf?download=true'
});

// Optional assets are never fetched by first-run setup and never block
// journaling. Each one only turns on a verification or vision capability, and
// the photo intake agent degrades one step when it is absent.

// MiniCPM-V 4.7's own vision projector. It is published under the same file
// name as the OCR projector, so it is stored locally under a distinct name.
const VISION_PROJECTOR = Object.freeze({
  id: 'visionProjector',
  label: model.labels.photoReaderVision,
  file: 'mmproj-v47-f16-4x.gguf',
  bytes: 901033888,
  sha256: '1e0ab439877e6896ded59ff24cdd242fdffb236394f6fc4a5b019cbd60bb5f4a',
  url: 'https://huggingface.co/openbmb/MiniCPM-V-4.7-1B-gguf/resolve/e81247fa2eac0d99e43aeac55da199221959af15/mmproj-model-f16-4x.gguf?download=true',
  optional: true
});

// MiniCPM-OCR Jev is a decision model: it scores whether OCR text matches the
// source image in one forward pass. It is served by the bundled llama-server.
const JEV_MODEL = Object.freeze({
  id: 'jevJudge',
  label: model.labels.verificationReader,
  file: 'MiniCPM-OCR-Jev-Q4_K_M.gguf',
  bytes: 1274405248,
  sha256: 'f4921483b445b32c25c4c77ddca9f86e707b0f505ecc3dfef31e041dff6f4edb',
  url: 'https://huggingface.co/openbmb/MiniCPM-OCR-Jev-gguf/resolve/6bd2b4b932bbab92de97cea4cc6a754db96fc848/MiniCPM-OCR-Jev-Q4_K_M.gguf?download=true',
  optional: true
});

const JEV_PROJECTOR = Object.freeze({
  id: 'jevProjector',
  label: model.labels.verificationReaderSupport,
  file: 'mmproj-model-f16.gguf',
  bytes: 671372416,
  sha256: 'cad9364b900f79a90c12e371aa07a7cb901966c9f673262379c31b051eeb313a',
  url: 'https://huggingface.co/openbmb/MiniCPM-OCR-Jev-gguf/resolve/6bd2b4b932bbab92de97cea4cc6a754db96fc848/mmproj-model-f16.gguf?download=true',
  optional: true
});

const DOWNLOADABLE_MODELS = Object.freeze([
  COMPANION_MODEL,
  OCR_MODEL,
  OCR_PROJECTOR,
  VISION_PROJECTOR,
  JEV_MODEL,
  JEV_PROJECTOR
]);
const MODEL_BY_ID = Object.freeze(
  Object.fromEntries(DOWNLOADABLE_MODELS.map((model) => [model.id, model]))
);

module.exports = {
  COMPANION_MODEL,
  OCR_MODEL,
  OCR_PROJECTOR,
  VISION_PROJECTOR,
  JEV_MODEL,
  JEV_PROJECTOR,
  DOWNLOADABLE_MODELS,
  MODEL_BY_ID
};
