import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const { JevServer } = require('../src/main/jev-server.js');
const { createJevClient } = require('../src/main/jev-client.js');
const { resolveOcrPaths } = require('../src/main/ocr-utils.js');

const appRoot = path.resolve('.');
const paths = resolveOcrPaths({ isPackaged: false, appRoot });
const jevModelPath = path.join(appRoot, 'models', 'MiniCPM-OCR-Jev-Q4_K_M.gguf');
const jevProjectorPath = path.join(appRoot, 'models', 'mmproj-model-f16.gguf');
const fixturePath = path.join(appRoot, 'tests', 'fixtures', 'ocr-journal-page.png');

const GOOD = 'The river after rain.';
const CORRUPTED = 'The river after ruin.';

async function main() {
  if (!fs.existsSync(jevModelPath) || !fs.existsSync(jevProjectorPath)) {
    console.log('The optional second-check reader is not installed; skipping.');
    console.log('Run "npm run model:fetch -- --all" to install it.');
    return;
  }
  if (!fs.existsSync(fixturePath)) {
    throw new Error(`Missing OCR fixture at ${fixturePath}.`);
  }

  const crop = await sharp(fixturePath)
    .extract({ left: 0, top: 190, width: 1000, height: 50 })
    .png()
    .toBuffer();
  const imageDataUrl = `data:image/png;base64,${crop.toString('base64')}`;

  const server = new JevServer({
    runtimePath: paths.runtimePath,
    gpuRuntimePath: paths.gpuRuntimePath,
    modelPath: jevModelPath,
    projectorPath: jevProjectorPath,
    computeMode: process.env.LICHEN_COMPUTE_MODE === 'gpu' ? 'gpu' : 'cpu',
    threads: 8,
    idleTimeoutMs: 0
  });

  try {
    const started = performance.now();
    const baseUrl = await server.ensureStarted();
    if (!baseUrl.startsWith('http://127.0.0.1:')) {
      throw new Error(`Decision server did not bind to loopback: ${baseUrl}`);
    }
    console.log(
      `Decision server ready in ${Math.round(performance.now() - started)} ms at ${baseUrl}`
    );

    const client = createJevClient({ baseUrl });
    const scores = {};
    for (const [label, text] of [
      ['original reading', GOOD],
      ['corrupted reading', CORRUPTED]
    ]) {
      const begin = performance.now();
      const result = await client.score({
        imageDataUrl,
        text,
        width: 1000,
        height: 50
      });
      scores[label] = result.score;
      console.log(
        `${label}: ${result.score.toFixed(3)} in ${Math.round(performance.now() - begin)} ms`
      );
    }

    if (!(scores['original reading'] >= 0.85)) {
      console.error('The original reading did not pass the 0.85 threshold.');
      process.exitCode = 1;
    }
    if (!(scores['corrupted reading'] < scores['original reading'] - 0.2)) {
      console.error('The decision model did not separate the corrupted reading.');
      process.exitCode = 1;
    }
  } finally {
    await server.dispose();
  }
}

main().catch((error) => {
  console.error('\nJev smoke test failed:', error.message);
  if (error.details) console.error(String(error.details).slice(0, 500));
  process.exitCode = 1;
});
