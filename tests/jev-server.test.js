import { afterEach, describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {
  JevServer,
  JevServerError,
  buildServerArgs,
  findFreePort,
  serverBinaryName
} from '../src/main/jev-server.js';

const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(process.cwd(), '.test-tmp-jev-'));
  tempDirs.push(dir);
  return dir;
}

function writeFile(filePath, contents = 'x') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents, { mode: 0o600 });
  return filePath;
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = [];
  child.kill = (signal) => {
    child.killed.push(signal);
    setTimeout(() => child.emit('close', null, signal), 0);
  };
  return child;
}

function healthMock(responses) {
  const queue = [...responses];
  return async () => {
    if (queue.length > 1) return queue.shift()();
    return queue[0]();
  };
}

function okHealth() {
  return {
    ok: true,
    json: async () => ({ status: 'ok' })
  };
}

function loadingHealth() {
  return { ok: false, status: 503 };
}

function makeServer(overrides = {}) {
  const dir = makeTempDir();
  const runtimePath = writeFile(path.join(dir, 'llama-server'));
  const modelPath = writeFile(path.join(dir, 'jev.gguf'));
  const projectorPath = writeFile(path.join(dir, 'mmproj.gguf'));
  return new JevServer({
    runtimePath,
    modelPath,
    projectorPath,
    startupTimeoutMs: 3000,
    ...overrides
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('decision server arguments', () => {
  it('always binds the loopback address and picks a port', () => {
    const args = buildServerArgs({
      modelPath: '/models/jev.gguf',
      projectorPath: '/models/mmproj.gguf',
      port: 4321,
      gpu: false
    });
    expect(args).toEqual(expect.arrayContaining(['--host', '127.0.0.1']));
    expect(args).toEqual(expect.arrayContaining(['--port', '4321']));
    expect(args).toEqual(expect.arrayContaining(['-ngl', '0', '--no-mmproj-offload']));
    expect(args).toContain('--no-ui');
    expect(serverBinaryName('win32')).toBe('llama-server.exe');
    expect(serverBinaryName('linux')).toBe('llama-server');
  });

  it('asks for the video card only when requested', () => {
    const args = buildServerArgs({
      modelPath: '/models/jev.gguf',
      projectorPath: '/models/mmproj.gguf',
      port: 1,
      gpu: true
    });
    expect(args).toEqual(expect.arrayContaining(['-ngl', '99', '--mmproj-offload']));
  });

  it('finds a usable loopback port', async () => {
    const port = await findFreePort();
    expect(port).toBeGreaterThan(1024);
  });
});

describe('decision server lifecycle', () => {
  it('starts once the health check turns ok and reports a loopback base url', async () => {
    const spawns = [];
    const server = makeServer({
      spawnImpl: (...args) => {
        const child = fakeChild();
        spawns.push({ args, child });
        return child;
      },
      fetchImpl: healthMock([loadingHealth, loadingHealth, okHealth])
    });

    const baseUrl = await server.ensureStarted();
    expect(baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(spawns).toHaveLength(1);
    expect(spawns[0].args[1]).toContain('--host');
    expect(spawns[0].args[1]).toEqual(expect.arrayContaining(['--host', '127.0.0.1']));
    expect(server.running).toBe(true);

    await server.dispose();
    expect(server.baseUrl).toBe('');
  });

  it('is idempotent while running', async () => {
    let count = 0;
    const server = makeServer({
      spawnImpl: () => {
        count += 1;
        return fakeChild();
      },
      fetchImpl: healthMock([okHealth])
    });
    await server.ensureStarted();
    await server.ensureStarted();
    expect(count).toBe(1);
    await server.dispose();
  });

  it('refuses to start without the runtime or the reader files', async () => {
    const dir = makeTempDir();
    const modelPath = writeFile(path.join(dir, 'jev.gguf'));
    const projectorPath = writeFile(path.join(dir, 'mmproj.gguf'));
    const missingRuntime = new JevServer({
      runtimePath: path.join(dir, 'nope', 'llama-server'),
      modelPath,
      projectorPath
    });
    await expect(missingRuntime.ensureStarted()).rejects.toMatchObject({
      code: 'JEV_RUNTIME_MISSING'
    });
    await expect(missingRuntime.ensureStarted()).rejects.toBeInstanceOf(JevServerError);

    const missingModel = new JevServer({
      runtimePath: writeFile(path.join(dir, 'llama-server')),
      modelPath: path.join(dir, 'missing.gguf'),
      projectorPath
    });
    await expect(missingModel.ensureStarted()).rejects.toMatchObject({
      code: 'JEV_MODEL_MISSING'
    });
  });

  it('reports a process that exits before it is ready', async () => {
    const server = makeServer({
      spawnImpl: () => {
        const child = fakeChild();
        setTimeout(() => {
          child.stderr.emit('data', 'failed to init decision model');
          child.emit('close', 1, null);
        }, 0);
        return child;
      },
      fetchImpl: async () => loadingHealth()
    });
    await expect(server.ensureStarted()).rejects.toMatchObject({ code: 'JEV_EXITED' });
    await expect(server.ensureStarted()).rejects.toBeInstanceOf(JevServerError);
  });

  it('stops the child process and clears the port', async () => {
    let child = null;
    const server = makeServer({
      spawnImpl: () => {
        child = fakeChild();
        return child;
      },
      fetchImpl: healthMock([okHealth]),
      idleTimeoutMs: 0
    });
    await server.ensureStarted();
    await server.stop('test');
    expect(child.killed).toContain('SIGTERM');
    expect(server.baseUrl).toBe('');
    await server.dispose();
  });

  it('rejects work after being disposed', async () => {
    const server = makeServer({
      spawnImpl: () => fakeChild(),
      fetchImpl: healthMock([okHealth])
    });
    await server.dispose();
    await expect(server.ensureStarted()).rejects.toMatchObject({ code: 'JEV_DISPOSED' });
  });
});
