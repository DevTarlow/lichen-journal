import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPhotoIntake } from '../src/main/photo-intake.js';

const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lichen-photo-intake-test-'));
  tempDirs.push(dir);
  return dir;
}

function makeBitmap(width = 80, height = 40) {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 12; y <= 24; y += 1) {
    for (let x = 8; x < width - 8; x += 2) {
      const idx = (y * width + x) * 4;
      data[idx] = 0;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeHarness(initialStatus = {}) {
  const events = [];
  const createdServers = [];
  const status = {
    computeMode: 'cpu',
    threads: 4,
    runtimePath: '/runtime/cpu/llama-mtmd-cli',
    gpuRuntimePath: '/runtime/gpu/llama-mtmd-cli',
    ...initialStatus
  };

  let disposeGate = null;
  let nextDisposeDelay = false;

  const engine = {
    getStatus: () => ({ ...status }),
    async recognize() {
      return { text: 'Morning coffee by the river.', backend: status.computeMode };
    }
  };

  const modelStore = {
    getStatus: () => ({ verificationReady: true, visionReady: false }),
    getActivePath: (id) => {
      if (id === 'jevJudge') return '/models/jev.gguf';
      if (id === 'jevProjector') return '/models/jev-mmproj.gguf';
      return '';
    }
  };

  const intake = createPhotoIntake({
    engine,
    modelStore,
    tempDir: makeTempDir(),
    toBitmap: () => makeBitmap(),
    encodeBitmap: () => Buffer.from('png'),
    toDataUrl: () => 'data:image/png;base64,cG5n',
    createServer(options) {
      const id = createdServers.length + 1;
      events.push(`create:${id}`);
      const server = {
        id,
        options,
        touch() {},
        async ensureStarted() {
          events.push(`start:${id}`);
          return `http://127.0.0.1:${4000 + id}`;
        },
        async stop() {
          events.push(`stop:${id}`);
        },
        async dispose() {
          events.push(`dispose:begin:${id}`);
          if (nextDisposeDelay) {
            nextDisposeDelay = false;
            await new Promise((resolve) => {
              disposeGate = resolve;
            });
          }
          events.push(`dispose:end:${id}`);
        }
      };
      createdServers.push(server);
      return server;
    },
    createClient() {
      return {
        async score() {
          return { score: 0.95 };
        }
      };
    }
  });

  return {
    intake,
    status,
    events,
    createdServers,
    delayNextDispose() {
      nextDisposeDelay = true;
    },
    releaseDispose() {
      if (disposeGate) {
        const resolve = disposeGate;
        disposeGate = null;
        resolve();
      }
    }
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('photo intake server lifecycle', () => {
  it('reuses the decision server when settings are unchanged and rebuilds on threads or runtime path changes', async () => {
    const harness = makeHarness();

    await harness.intake.run({ imagePath: '/tmp/one.png', requestId: 'req-1' });
    await harness.intake.run({ imagePath: '/tmp/two.png', requestId: 'req-2' });
    expect(harness.createdServers).toHaveLength(1);

    harness.status.threads = 8;
    await harness.intake.run({ imagePath: '/tmp/three.png', requestId: 'req-3' });
    expect(harness.createdServers).toHaveLength(2);
    expect(harness.createdServers[1].options.threads).toBe(8);

    harness.status.runtimePath = '/runtime/cpu-v2/llama-mtmd-cli';
    await harness.intake.run({ imagePath: '/tmp/four.png', requestId: 'req-4' });
    expect(harness.createdServers).toHaveLength(3);
    expect(harness.createdServers[2].options.runtimePath).toBe('/runtime/cpu-v2/llama-mtmd-cli');

    harness.status.gpuRuntimePath = '/runtime/gpu-v2/llama-mtmd-cli';
    await harness.intake.run({ imagePath: '/tmp/five.png', requestId: 'req-5' });
    expect(harness.createdServers).toHaveLength(4);
    expect(harness.createdServers[3].options.gpuRuntimePath).toBe('/runtime/gpu-v2/llama-mtmd-cli');

    await harness.intake.dispose();
  });

  it('awaits previous server disposal before creating or starting the replacement', async () => {
    const harness = makeHarness({ computeMode: 'gpu' });

    await harness.intake.run({ imagePath: '/tmp/one.png', requestId: 'req-1' });
    expect(harness.createdServers).toHaveLength(1);

    harness.status.computeMode = 'cpu';
    harness.delayNextDispose();
    const rebuildRun = harness.intake.run({ imagePath: '/tmp/two.png', requestId: 'req-2' });

    // Give microtasks a chance to run; creation of server 2 must still be blocked on dispose 1.
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(harness.events).toContain('dispose:begin:1');
    expect(harness.events).not.toContain('create:2');
    expect(harness.events).not.toContain('start:2');

    harness.releaseDispose();
    await rebuildRun;

    const endDisposeIndex = harness.events.indexOf('dispose:end:1');
    const createSecondIndex = harness.events.indexOf('create:2');
    const startSecondIndex = harness.events.indexOf('start:2');
    expect(endDisposeIndex).toBeGreaterThan(-1);
    expect(createSecondIndex).toBeGreaterThan(endDisposeIndex);
    expect(startSecondIndex).toBeGreaterThan(createSecondIndex);

    await harness.intake.dispose();
  });
});
