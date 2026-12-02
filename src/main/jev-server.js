'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

// Supervises the bundled llama.cpp decision server that answers MiniCPM-OCR Jev
// questions. It is started lazily for one photo import, always bound to the
// loopback address, and stopped when it has been idle. This is a local child
// process, not a network client: nothing here resolves a remote host.

const DEFAULT_STARTUP_TIMEOUT_MS = 90_000;
const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
const HEALTH_INTERVAL_MS = 250;
const LOG_TAIL_BYTES = 8000;

class JevServerError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'JevServerError';
    this.code = code;
    this.details = details;
  }
}

function serverBinaryName(platform = process.platform) {
  return platform === 'win32' ? 'llama-server.exe' : 'llama-server';
}

function filePresent(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

function findFreePort(createServer = net.createServer) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function buildServerArgs({
  modelPath,
  projectorPath,
  port,
  gpu,
  threads = 4,
  contextSize = 4096
}) {
  const safeThreads = Math.max(1, Math.min(16, Math.trunc(Number(threads) || 4)));
  return [
    '-m',
    modelPath,
    '--mmproj',
    projectorPath,
    '-c',
    String(contextSize),
    '-t',
    String(safeThreads),
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--no-ui',
    '--log-colors',
    'off',
    '-ngl',
    gpu ? '99' : '0',
    gpu ? '--mmproj-offload' : '--no-mmproj-offload'
  ];
}

class JevServer extends EventEmitter {
  constructor({
    runtimePath,
    gpuRuntimePath = '',
    modelPath,
    projectorPath,
    computeMode = 'cpu',
    threads = 4,
    startupTimeoutMs = DEFAULT_STARTUP_TIMEOUT_MS,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    spawnImpl = spawn,
    fetchImpl = globalThis.fetch,
    binaryName = serverBinaryName()
  } = {}) {
    super();
    if (!runtimePath || !modelPath || !projectorPath) {
      throw new JevServerError(
        'JEV_INVALID',
        'The decision server needs a runtime, a model, and a projector.'
      );
    }
    this.runtimePath = runtimePath;
    this.gpuRuntimePath = typeof gpuRuntimePath === 'string' ? gpuRuntimePath : '';
    this.modelPath = modelPath;
    this.projectorPath = projectorPath;
    this.computeMode = computeMode === 'gpu' ? 'gpu' : 'cpu';
    this.threads = threads;
    this.startupTimeoutMs = startupTimeoutMs;
    this.idleTimeoutMs = idleTimeoutMs;
    this.spawnImpl = spawnImpl;
    this.fetchImpl = fetchImpl;
    this.binaryName = binaryName;
    this.child = null;
    this.port = 0;
    this.ready = false;
    this.starting = null;
    this.idleTimer = null;
    this.stderrTail = '';
    this.exitInfo = null;
    this.disposed = false;
    this.stopping = null;
  }

  get baseUrl() {
    return this.port ? `http://127.0.0.1:${this.port}` : '';
  }

  get running() {
    return Boolean(this.child && this.ready);
  }

  #selected() {
    const gpu =
      this.computeMode === 'gpu' &&
      Boolean(this.gpuRuntimePath) &&
      filePresent(this.gpuRuntimePath);
    const binary = path.join(
      gpu ? path.dirname(this.gpuRuntimePath) : path.dirname(this.runtimePath),
      this.binaryName
    );
    return { binary, gpu };
  }

  touch() {
    if (!this.ready) return;
    this.#armIdle();
  }

  #armIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (!(this.idleTimeoutMs > 0)) return;
    this.idleTimer = setTimeout(() => {
      this.stop('idle').catch(() => {});
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  async ensureStarted() {
    if (this.disposed) {
      throw new JevServerError('JEV_DISPOSED', 'The second-check reader is shutting down.');
    }
    if (this.running) {
      this.touch();
      return this.baseUrl;
    }
    if (this.starting) return this.starting;
    this.starting = this.#start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async #start() {
    const { binary, gpu } = this.#selected();
    if (!filePresent(binary)) {
      throw new JevServerError(
        'JEV_RUNTIME_MISSING',
        'The second-check reader runtime is missing from this installation.',
        binary
      );
    }
    if (!filePresent(this.modelPath) || !filePresent(this.projectorPath)) {
      throw new JevServerError(
        'JEV_MODEL_MISSING',
        'The second-check reader files are not installed.',
        filePresent(this.modelPath) ? this.projectorPath : this.modelPath
      );
    }

    const port = await findFreePort();
    const args = buildServerArgs({
      modelPath: this.modelPath,
      projectorPath: this.projectorPath,
      port,
      gpu,
      threads: this.threads
    });
    await this.#spawnAndWait(binary, args, port);
    this.port = port;
    this.ready = true;
    this.#armIdle();
    this.emit('ready', { port, gpu });
    return this.baseUrl;
  }

  #spawnAndWait(binary, args, port) {
    return new Promise((resolve, reject) => {
      let child;
      let settled = false;
      let exitError = null;
      const settle = (error) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve();
      };
      try {
        child = this.spawnImpl(binary, args, {
          cwd: path.dirname(binary),
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
      } catch (error) {
        reject(
          new JevServerError(
            'JEV_START_FAILED',
            'The second-check reader could not start.',
            error && error.message
          )
        );
        return;
      }
      this.child = child;
      this.port = port;
      this.exitInfo = null;
      const capture = (chunk) => {
        this.stderrTail = `${this.stderrTail}${chunk}`.slice(-LOG_TAIL_BYTES);
      };
      child.stdout?.on('data', (chunk) => capture(String(chunk)));
      child.stderr?.on('data', (chunk) => capture(String(chunk)));
      child.on('error', (error) => {
        exitError = new JevServerError(
          'JEV_START_FAILED',
          'The second-check reader could not start.',
          error && error.message
        );
        settle(exitError);
      });
      child.on('close', (code, signal) => {
        this.ready = false;
        this.child = null;
        this.exitInfo = { code, signal, at: Date.now() };
        this.emit('exit', this.exitInfo);
        if (exitError) {
          settle(exitError);
          return;
        }
        const detail = this.stderrTail.trim().split('\n').slice(-3).join(' ').slice(0, 400);
        settle(
          new JevServerError(
            'JEV_EXITED',
            'The second-check reader stopped before it was ready.',
            detail || (signal ? `Stopped by ${signal}.` : `Exited with code ${code}.`)
          )
        );
      });

      const deadline = Date.now() + this.startupTimeoutMs;
      const poll = async () => {
        if (settled) return;
        if (Date.now() > deadline) {
          this.#kill(child);
          settle(
            new JevServerError(
              'JEV_TIMEOUT',
              'The second-check reader took too long to start.',
              this.stderrTail.trim().split('\n').slice(-2).join(' ').slice(0, 400)
            )
          );
          return;
        }
        try {
          const response = await this.fetchImpl(`http://127.0.0.1:${port}/health`);
          if (response && response.ok) {
            let payload = null;
            try {
              payload = await response.json();
            } catch {
              payload = null;
            }
            if (!payload || payload.status === 'ok') {
              settle();
              return;
            }
          }
        } catch {
          // The server is still loading; keep asking.
        }
        if (!settled) {
          const timer = setTimeout(poll, HEALTH_INTERVAL_MS);
          timer.unref?.();
        }
      };
      poll();
    });
  }

  #kill(child) {
    if (!child) return;
    try {
      child.kill('SIGTERM');
    } catch {
      // The process may already have exited.
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore a process that already exited.
      }
    }, 2000);
    timer.unref?.();
  }

  async stop(reason = 'manual') {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const child = this.child;
    this.ready = false;
    if (!child) {
      this.port = 0;
      return;
    }
    if (this.stopping) return this.stopping;
    this.stopping = new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      child.once('close', finish);
      this.#kill(child);
      const timeout = setTimeout(finish, 4000);
      timeout.unref?.();
    }).finally(() => {
      this.stopping = null;
      this.child = null;
      this.port = 0;
      this.emit('stopped', { reason });
    });
    return this.stopping;
  }

  async dispose() {
    this.disposed = true;
    await this.stop('dispose');
    this.removeAllListeners();
  }
}

module.exports = {
  DEFAULT_STARTUP_TIMEOUT_MS,
  DEFAULT_IDLE_TIMEOUT_MS,
  JevServerError,
  serverBinaryName,
  findFreePort,
  buildServerArgs,
  JevServer
};
