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
  let activeSessions = 0;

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

  let serverConfigKey = '';
  let serverTransition = Promise.resolve();

  // Lifecycle invariant: serialize server rebuilds and disposal so a previous
  // JevServer finishes shutting down before a replacement is created or started,
  // ensuring two Vulkan runtimes never initialize concurrently.
  async function ensureServer() {
    const transition = async () => {
      if (disposed) {
        throw new Error('The photo reader is shutting down.');
      }
      const readerStatus = engine.getStatus();
      const paths = assets();
      const mode = readerStatus.computeMode === 'gpu' ? 'gpu' : 'cpu';
      const threads = readerStatus.threads || 8;
      const runtimePath = readerStatus.runtimePath || '';
      const gpuRuntimePath = readerStatus.gpuRuntimePath || '';
      const nextKey = [
        mode,
        paths.jevModel || '',
        paths.jevProjector || '',
        threads,
        runtimePath,
        gpuRuntimePath
      ].join('|');
      if (server && serverConfigKey === nextKey) return server;
      if (server) {
        const previous = server;
        server = null;
        serverConfigKey = '';
        try {
          await previous.dispose();
        } catch {
          // Replacement must still proceed if the previous process closed with an error.
        }
      }
      if (disposed) {
        throw new Error('The photo reader is shutting down.');
      }
      serverConfigKey = nextKey;
      server = createServer({
        runtimePath: readerStatus.runtimePath,
        gpuRuntimePath: readerStatus.gpuRuntimePath,
        modelPath: paths.jevModel,
        projectorPath: paths.jevProjector,
        computeMode: mode,
        threads,
        // The decision server is scoped to the photo import that started it, not
        // to a fixed idle window: on a slow CPU the whole-page read can outlast
        // any short timer before the first score arrives. run() stops it in its
        // finally, so the cold start (about 1.3 s on the reference machine) is
        // paid once per import and the model never stays resident between them.
        idleTimeoutMs: 0
      });
      return server;
    };
    const next = serverTransition.then(transition, transition);
    serverTransition = next.catch(() => {});
    return next;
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

    // Start the decision server lazily on the first score request (after the
    // whole-page OCR subprocess exits) so two Vulkan runtimes never initialize
    // concurrently on the same GPU, and failed/empty parses never spawn Jev.
    let decisionServer = null;
    let decisionStartup = null;
    let judge = null;
    if (state.verificationReady && paths.jevModel && paths.jevProjector) {
      decisionServer = await ensureServer();
      activeSessions += 1;
      const startDecisionServer = () => {
        if (!decisionStartup) {
          decisionStartup = decisionServer.ensureStarted().catch((error) => {
            notes.push(photoReaderCopy.notes.validationUnavailable);
            throw error;
          });
          decisionStartup.catch(() => {});
        }
        return decisionStartup;
      };
      judge = {
        async score(args) {
          const baseUrl = await startDecisionServer();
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
      if (decisionServer) {
        activeSessions = Math.max(0, activeSessions - 1);
        if (activeSessions === 0) {
          try {
            await decisionServer.stop('session');
          } catch {
            // A failed stop must never fail the read; shutdown retries on quit.
          }
        }
      }
    }
  }

  async function dispose() {
    disposed = true;
    const runDispose = async () => {
      if (server) {
        const current = server;
        server = null;
        serverConfigKey = '';
        try {
          await current.dispose();
        } catch {
          // Shutdown must never throw.
        }
      }
    };
    const next = serverTransition.then(runDispose, runDispose);
    serverTransition = next.catch(() => {});
    return next;
  }

  return { run, dispose };
}

module.exports = { createPhotoIntake };
