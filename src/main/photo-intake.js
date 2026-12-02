'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { JevServer } = require('./jev-server');
const { createJevClient } = require('./jev-client');
const { runPhotoIntake } = require('./ocr-agent');
const { photoReader: photoReaderCopy } = require('./copy');

// Glue between the photo intake agent and the desktop app. It owns the parts the
// agent deliberately does not: the Electron bitmap conversions, the 0600
// temporary crop files (all unlinked before the request returns), the optional
// decision server, and the MiniCPM-V 4.7 vision adapter.

function createPhotoIntake({
  engine,
  modelStore,
  tempDir,
  toBitmap,
  encodeBitmap,
  toDataUrl,
  trackTempFile = null,
  createServer = (options) => new JevServer(options),
  createClient = (options) => createJevClient(options)
} = {}) {
  if (!engine) throw new Error('Photo intake needs the photo reader.');
  if (!tempDir) throw new Error('Photo intake needs a temporary directory.');

  let server = null;
  let disposed = false;

  const assets = () => {
    if (!modelStore) return {};
    return {
      companion: modelStore.getActivePath('companion'),
      jevModel: modelStore.getActivePath('jevJudge'),
      jevProjector: modelStore.getActivePath('jevProjector'),
      visionProjector: modelStore.getActivePath('visionProjector')
    };
  };

  const status = () => {
    if (!modelStore) return {};
    return modelStore.getStatus();
  };

  function ensureServer() {
    if (server) return server;
    const readerStatus = engine.getStatus();
    const paths = assets();
    server = createServer({
      runtimePath: readerStatus.runtimePath,
      gpuRuntimePath: readerStatus.gpuRuntimePath,
      modelPath: paths.jevModel,
      projectorPath: paths.jevProjector,
      computeMode: readerStatus.computeMode === 'gpu' ? 'gpu' : 'cpu',
      threads: readerStatus.threads || 8,
      idleTimeoutMs: 120_000
    });
    return server;
  }

  async function run({ imagePath, requestId, signal, onProgress = () => {} }) {
    if (disposed) {
      throw new Error('The photo reader is shutting down.');
    }
    let bitmap;
    try {
      bitmap = toBitmap(imagePath);
    } catch {
      bitmap = null;
    }
    if (!bitmap) {
      throw new Error('That photo could not be opened.');
    }

    const state = status();
    const paths = assets();
    const notes = [];

    // The decision server starts in the background while the page is read.
    let decisionServer = null;
    let decisionStartup = null;
    let judge = null;
    if (state.verificationReady && paths.jevModel && paths.jevProjector) {
      decisionServer = ensureServer();
      decisionStartup = decisionServer.ensureStarted().catch((error) => {
        notes.push(photoReaderCopy.notes.validationUnavailable);
        throw error;
      });
      decisionStartup.catch(() => {});
      judge = {
        async score(args) {
          const baseUrl = await decisionStartup;
          decisionServer.touch();
          const client = createClient({ baseUrl });
          try {
            return await client.score(args);
          } finally {
            decisionServer.touch();
          }
        }
      };
    }

    const visionAvailable = Boolean(
      state.visionReady && paths.companion && paths.visionProjector
    );
    const vision = visionAvailable
      ? {
          available: true,
          async read({ imagePath: cropPath, prompt }) {
            const result = await engine.readWith({
              modelPath: paths.companion,
              projectorPath: paths.visionProjector,
              prompt,
              imagePath: cropPath,
              requestId
            });
            return result && result.text ? result.text : '';
          }
        }
      : null;

    const crops = new Set();
    const cropStore = {
      async write(cropBitmap, label) {
        const name = `lichen-crop-${crypto.randomBytes(8).toString('hex')}.png`;
        const cropPath = path.join(tempDir, name);
        fs.writeFileSync(cropPath, encodeBitmap(cropBitmap), { mode: 0o600 });
        crops.add(cropPath);
        if (trackTempFile) trackTempFile(cropPath);
        return cropPath;
      },
      async removeAll() {
        for (const cropPath of crops) {
          try {
            fs.rmSync(cropPath, { force: true });
          } catch {
            // The OS temp directory is swept eventually.
          }
        }
        crops.clear();
      }
    };

    try {
      const result = await runPhotoIntake({
        imagePath,
        bitmap,
        engine,
        cropStore,
        judge,
        vision,
        toDataUrl,
        onProgress(event) {
          if (decisionServer) decisionServer.touch();
          if (typeof onProgress === 'function') onProgress(event);
        },
        signal,
        requestId
      });
      return {
        ...result,
        notes: [...new Set([...(result.notes || []), ...notes])]
      };
    } finally {
      await cropStore.removeAll();
    }
  }

  async function dispose() {
    disposed = true;
    if (server) {
      try {
        await server.dispose();
      } catch {
        // Shutdown must never throw.
      }
      server = null;
    }
  }

  return { run, dispose };
}

module.exports = { createPhotoIntake };
