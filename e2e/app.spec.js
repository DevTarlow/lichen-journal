import { test, expect, _electron as electron } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import AdmZip from 'adm-zip';

const ROOT = process.cwd();
const require = createRequire(path.join(ROOT, 'e2e', 'app.spec.js'));
const { Vault } = require('../src/main/db.js');
const { computeCapabilities } = require('../src/main/compute-utils.js');
const sharp = require('sharp');
const BODY = 'The moss by the river was bright after the rain. I felt quiet and a little hopeful.';

const COMPANION_MODEL_FILE = 'MiniCPM-V-4_7-1B-Q4_K_M.gguf';

function companionModelPath(extraEnv = {}) {
  const dir =
    extraEnv.LICHEN_MODEL_DIR ||
    process.env.LICHEN_MODEL_DIR ||
    path.join(ROOT, 'models');
  return path.join(dir, COMPANION_MODEL_FILE);
}

function hasCompanionModel(extraEnv = {}) {
  return fs.existsSync(companionModelPath(extraEnv));
}

async function launchApp(userDataDir, extraEnv = {}, options = {}) {
  const app = await electron.launch({
    args: [`--user-data-dir=${userDataDir}`,
      '--disable-gpu',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--no-sandbox',
      '.'],
    cwd: ROOT,
    env: {
      ...process.env,
      LICHEN_USER_DATA_DIR: userDataDir,
      LICHEN_ENABLE_GPU: '0',
      ELECTRON_OZONE_PLATFORM_HINT: 'x11',
      ...extraEnv
    }
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.app-header', { timeout: 45_000 });
  if (options.dismissModelSetup !== false && !hasCompanionModel(extraEnv)) {
    const setup = page.getByTestId('model-setup');
    try {
      await setup.waitFor({ state: 'visible', timeout: 3000 });
      await page.getByTestId('model-setup-not-now').click();
      await setup.waitFor({ state: 'hidden', timeout: 5000 });
    } catch {
      // No first-run setup was shown, or it was already dismissed.
    }
  }
  return { app, page, errors };
}



async function startModelServer(files) {
  const server = http.createServer((request, response) => {
    const data = files[request.url.split('?')[0]];
    if (!data) {
      response.writeHead(404);
      response.end('missing');
      return;
    }
    response.writeHead(200, { 'Content-Length': data.length });
    response.end(data);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

function makeUserDataDir() {
  return fs.mkdtempSync(path.join(ROOT, '.e2e-userdata-'));
}

test('boots into an empty private vault', async () => {
  test.setTimeout(60_000);
  const userDataDir = makeUserDataDir();
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await expect(page.getByRole('heading', { name: 'Lichen Journal' }).first()).toBeVisible();
    await expect(page.getByTestId('security-badge')).toBeVisible();
    await expect(page.getByText('A quiet place to put your day into words.', { exact: false })).toBeVisible();
    await expect(page.getByLabel('Journal entry')).toBeVisible();
    await expect(page.locator('.page-front .save-state')).toContainText('Not saved yet');
    await expect(page.locator('.editor-actions')).toHaveCount(0);
    await expect(page.locator('.sidebar-footer .vault-link')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open settings' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Finish page' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Finish page' })).toBeDisabled();
    await expect(page.locator('.overview-pane')).toBeHidden();
    await expect(page.locator('.companion-card')).toBeVisible();
    await expect(page.locator('.tend-card')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('autosaves on close, reloads, searches, and keeps theme', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  let { app, page, errors } = await launchApp(userDataDir);
  try {
    await page.getByRole('button', { name: /Start writing/ }).click();
    await page.getByLabel('Entry title').fill('River notes');
    await page.getByLabel('Journal entry').fill(BODY);
    // Close before the 450ms autosave debounce so the close handshake is exercised.
    await app.close();

    ({ app, page, errors } = await launchApp(userDataDir));
    await expect(page.getByLabel('Entry title')).toHaveValue('River notes');
    await expect(page.getByLabel('Journal entry')).toHaveValue(BODY);
    await expect(page.locator('.page-front .save-state')).toContainText(/Saved at|Saved locally/);

    await page.getByLabel('Search journal entries').fill('moss');
    const result = page.locator('.entry-row').filter({ hasText: 'River notes' });
    await expect(result).toBeVisible();
    await expect(page.locator('.entry-row mark').first()).toHaveText(/moss/i);

    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(page.getByRole('button', { name: 'Finish page' })).toBeEnabled();
    await expect(page.locator('.calendar-day.is-selected')).toHaveClass(/has-entry/);

    const html = page.locator('html');
    const initialTheme = await html.getAttribute('data-theme');
    await page.getByRole('button', { name: /Switch to .* theme/ }).click();
    await expect(html).toHaveAttribute('data-theme', initialTheme === 'dark' ? 'light' : 'dark');
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('settings exposes the vault, verifies offline, and double-confirms purge', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await page.getByRole('button', { name: /Start writing/ }).click();
    await page.getByLabel('Entry title').fill('To be cleared');
    await page.getByLabel('Journal entry').fill(BODY);
    await expect(page.locator('.page-front .save-state')).toContainText(/Saved at|Saved locally/);

    await page.getByRole('button', { name: 'Open settings' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    if (
      hasCompanionModel() &&
      (process.platform === 'linux' || process.platform === 'win32') &&
      process.arch === 'x64'
    ) {
      await expect(page.getByLabel('Faster answers with my video card')).toBeVisible();
      await expect(page.getByText('Using the standard computer setting.')).toBeVisible();
    }

    await page.getByRole('tab', { name: 'Privacy & about' }).click();
    await page.getByRole('button', { name: 'Test offline protection' }).click();
    await expect(page.getByText('Passed. Outbound network connections are blocked.')).toBeVisible({
      timeout: 15_000
    });

    await page.getByRole('tab', { name: 'Backup & data' }).click();
    const databasePath = await page
      .locator('.path-row')
      .filter({ hasText: 'Journal file' })
      .locator('code')
      .innerText();
    expect(databasePath).toContain(userDataDir);
    expect(databasePath).toContain('lichen_journal.sqlite');

    const exposedPath = await page.evaluate(async () => {
      const response = await window.lichen.vault.getPath();
      return response.data.dbPath;
    });
    expect(exposedPath).toBe(databasePath);

    const exportPath = path.join(userDataDir, 'export.zip');
    await app.evaluate(({ dialog }, destination) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    }, exportPath);
    await page.getByRole('button', { name: 'Save backup (ZIP)' }).click();
    await expect(page.getByText(/Backup saved: 1 entry/)).toBeVisible({ timeout: 20_000 });
    expect(fs.existsSync(exportPath)).toBe(true);
    const archive = new AdmZip(exportPath);
    const names = archive.getEntries().map((entry) => entry.entryName);
    expect(names).toContain('metadata.json');
    expect(names.some((name) => name.endsWith('.md'))).toBe(true);
    expect(JSON.parse(archive.readAsText('metadata.json')).entries).toHaveLength(1);

    await page.getByRole('button', { name: 'Delete entire journal…' }).click();
    await expect(page.getByText('Delete 1 entry forever?')).toBeVisible();
    const confirmInput = page.locator('#purge-confirmation');
    await expect(confirmInput).toBeVisible();
    const destructive = page.getByRole('button', { name: 'Permanently delete journal' });
    await expect(destructive).toBeDisabled();
    await confirmInput.fill('DELETE');
    await expect(destructive).toBeEnabled();
    await destructive.click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('A quiet place to put your day into words.', { exact: false })).toBeVisible();
    await expect(page.locator('.page-front .save-state')).toContainText('Not saved yet');

    await page.getByLabel('Search journal entries').fill('moss');
    await expect(page.getByText('No pages match that search.')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});


test('checks the video card without exposing driver details', async () => {
  test.setTimeout(120_000);
  if (!((process.platform === 'linux' || process.platform === 'win32') && process.arch === 'x64')) {
    test.skip();
    return;
  }
  if (!hasCompanionModel()) {
    test.skip();
    return;
  }
  const userDataDir = makeUserDataDir();
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await page.getByRole('button', { name: 'Open settings' }).click();
    const toggle = page.getByLabel('Faster answers with my video card');
    await expect(toggle).toBeVisible();
    const status = page.locator('.compute-fineprint');
    await expect(status).toContainText('Using the standard computer setting.');
    await toggle.click();
    await expect(status).toContainText(/Using your video card|standard computer setting|processor/i, {
      timeout: 90_000
    });
    const copy = await status.innerText();
    expect(copy).not.toMatch(/CUDA|Vulkan|Metal|VRAM/i);
    const saved = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf8')
    );
    expect(saved.compute.choiceMade).toBe(true);
    expect(saved.compute.mode).toMatch(/^(cpu|gpu)$/);
    if (saved.compute.mode === 'gpu') {
      expect(saved.compute.verified).toBe(true);
      expect(copy).toMatch(/Using your video card/i);
    } else {
      expect(saved.compute.verified).toBe(false);
      expect(copy).toMatch(/standard computer setting|processor/i);
    }
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('Finish page walks the page through the after-writing overview', async () => {
  test.setTimeout(150_000);
  if (!hasCompanionModel()) {
    test.skip();
    return;
  }
  const userDataDir = makeUserDataDir();
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await page.getByRole('button', { name: /Start writing/ }).click();
    await page.getByLabel('Entry title').fill('Late afternoon');
    await page
      .getByLabel('Journal entry')
      .fill(
        'I sat by the window as the light turned gold. I felt a small ache and a quiet gratitude at the same time.'
      );
    await expect(page.locator('.page-front .save-state')).toContainText(/Saved at|Saved locally/);

    // The rail says what it is reading and lets the writer pick an angle.
    await expect(page.locator('.companion-context')).toContainText('Reading this page');
    const lensRow = page.locator('.lens-row');
    await expect(lensRow.getByRole('button')).toHaveCount(4);
    const directLens = lensRow.getByRole('button', { name: 'Direct', exact: true });
    await directLens.click();
    await expect(directLens).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.reflection-block .section-label')).toContainText('A direct question');

    await page
      .locator('.companion-card')
      .getByRole('button', { name: 'Ask a question' })
      .click();
    const answerDialog = page.getByRole('dialog');
    await expect(answerDialog).toBeVisible({ timeout: 60_000 });
    await expect(answerDialog).toContainText('?');
    await answerDialog.getByRole('button', { name: 'Not now' }).click();
    await expect(answerDialog).toHaveCount(0);
    const finishedReflection = page.locator('.reflection-quote:not(.is-streaming)');
    await expect(finishedReflection).toBeVisible({ timeout: 60_000 });
    await expect(finishedReflection).toContainText('?');
    await expect(page.locator('.companion-status')).toContainText('Ready');

    // Moving to the companion rail must not cover the page; details omit CPU threads.
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);
    await page.locator('.companion-info').hover();
    const companionDetails = page.locator('.companion-status-tooltip');
    await expect(companionDetails).toBeVisible();
    await expect(companionDetails).toContainText('This computer');
    await expect(companionDetails).not.toContainText(/threads/i);
    await expect(companionDetails).toContainText('Size');

    const overview = page.locator('.overview-pane');
    await expect(overview).toBeHidden();
    await page.getByRole('button', { name: 'Finish page' }).click();
    await expect(overview).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your page is complete.' })).toBeVisible({
      timeout: 120_000
    });

    const rows = overview.locator('.overview-rows');
    await expect(rows).toContainText('Mood');
    await expect(rows).toContainText('Themes');
    await expect(rows).toContainText('Page colors');
    await overview.getByRole('button', { name: /Mood 8 of 10/ }).click();
    await expect(rows).toContainText('8 / 10');

    await overview.locator('.overview-back').click();
    await expect(overview).toBeHidden();
    await expect(page.getByLabel('Entry title')).toHaveValue('Late afternoon');
    await expect(page.getByLabel('Journal entry')).toHaveValue(/small ache/);

    await expect(page.locator('.finish-status')).toContainText('Page finished');
    await expect(page.getByRole('button', { name: 'Page finished' })).toHaveCount(0);
    const reviewButton = page.getByRole('button', { name: 'Review' });
    await expect(reviewButton).toBeVisible();

    await reviewButton.click();
    await expect(overview).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your page is complete.' })).toBeVisible();
    await expect(rows).toContainText('8 / 10');
    await expect(rows).toContainText('Themes');
    await expect(rows).toContainText('Page colors');
    await overview.locator('.overview-back').click();
    await expect(overview).toBeHidden();

    const entry = await page.evaluate(async () => {
      const now = new Date();
      const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
        now.getDate()
      ).padStart(2, '0')}`;
      const response = await window.lichen.vault.get(date);
      return response.data.entry;
    });
    expect(entry.reflection).toMatch(/\?$/);
    expect(entry.summary).toBeTruthy();
    expect(entry.mood).toBe(8);
    expect(entry.primaryEmotion).toBeTruthy();
    expect(entry.tags.length).toBeGreaterThan(0);
    expect(entry.palette.hex_colors).toHaveLength(3);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('Review reopens a saved reading without re-reading the page', async () => {
  test.setTimeout(60_000);
  const userDataDir = makeUserDataDir();
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;

  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date, title: 'Saved page', body: BODY });
  vault.applyMetadata(date, {
    summary: 'A quiet, hopeful page after the rain.',
    tags: ['moss', 'rain', 'quiet'],
    mood: 7,
    primary_emotion: 'hopeful'
  });
  vault.applyPalette(date, {
    hex_colors: ['#4f6b52', '#9db28f', '#e7e2d3'],
    vibe_name: 'quiet moss'
  });
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await expect(page.locator('.finish-status')).toContainText('Page finished');
    await page.getByRole('button', { name: 'Review' }).click();

    await expect(page.getByRole('heading', { name: 'Reading your page…' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Your page is complete.' })).toBeVisible();
    const rows = page.locator('.overview-rows');
    await expect(rows).toContainText('7 / 10');
    await expect(rows).toContainText('Themes');
    await expect(rows).toContainText('Page colors');

    await page.getByTestId('overview-mood-plus').click();
    await expect(rows).toContainText('8 / 10');
    await rows.getByRole('button', { name: /Tint page with #9db28f/i }).click();
    await expect(page.getByRole('heading', { name: 'Your page is complete.' })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('finds verified threads from the writer\'s own past pages', async () => {
  test.setTimeout(180_000);
  test.skip(!hasCompanionModel(), 'Companion model is not installed');

  const userDataDir = makeUserDataDir();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayDate = `${yesterday.getFullYear()}-${String(
    yesterday.getMonth() + 1
  ).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;

  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({
    date: yesterdayDate,
    title: 'River before',
    body: 'The moss by the river was bright after the rain. I walked slowly and felt quiet.'
  });
  vault.applyMetadata(yesterdayDate, {
    summary: 'A slow river walk after rain.',
    tags: ['moss', 'river', 'rain'],
    mood: 6,
    primary_emotion: 'quiet'
  });
  vault.saveEntry({ date: today, title: 'River again', body: BODY });
  vault.applyMetadata(today, {
    summary: 'A quiet, hopeful page after the rain.',
    tags: ['moss', 'rain', 'quiet'],
    mood: 7,
    primary_emotion: 'hopeful'
  });
  vault.applyPalette(today, {
    hex_colors: ['#4f6b52', '#9db28f', '#e7e2d3'],
    vibe_name: 'quiet moss'
  });
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await expect(page.locator('.finish-status')).toContainText('Page finished');
    await page.getByRole('button', { name: 'Review' }).click();
    await expect(page.getByRole('heading', { name: 'Your page is complete.' })).toBeVisible();

    const card = page.getByTestId('threads-card');
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Find past echoes' }).click();

    // The trace appears once the bounded loop has planned, queried, and passed
    // the local grounding gate.
    const traceToggle = card.getByTestId('agent-trace-toggle');
    await expect(traceToggle).toBeVisible({ timeout: 150_000 });
    await traceToggle.click();
    await expect(card.getByTestId('agent-trace-body')).toBeVisible();
    await expect(card.getByTestId('agent-trace-body')).toContainText(/Searched earlier entries/i);
    await expect(card.getByTestId('agent-trace-body')).toContainText(/verified against your entries/i);
    await expect(card.getByRole('button', { name: 'Check again' })).toBeVisible();

    const links = card.getByTestId('threads-links');
    if ((await links.count()) > 0) {
      // Anything shown must be a real stored sentence, never a paraphrase.
      await expect(links).toContainText(/moss|river|rain/i);
      await links.locator('button').first().click();
      await expect(page.getByLabel('Entry title')).toHaveValue('River before');

      // Return to today and reopen Review: both verified links and trace persist.
      await page.locator('.entry-row').filter({ hasText: 'River again' }).click();
      await expect(page.getByLabel('Entry title')).toHaveValue('River again');
      await page.getByRole('button', { name: 'Review' }).click();
      await expect(card.getByTestId('threads-links')).toContainText(/moss|river|rain/i);
      await expect(card.getByTestId('agent-trace-toggle')).toBeVisible();
      await card.getByTestId('agent-trace-toggle').click();
      await expect(card.getByTestId('agent-trace-body')).toBeVisible();

      const exportPath = path.join(userDataDir, 'threads-export.zip');
      await app.evaluate(({ dialog }, destination) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
      }, exportPath);
      const exportResult = await page.evaluate(() => window.lichen.vault.exportZip());
      expect(exportResult.ok).toBe(true);
      const archive = new AdmZip(exportPath);
      const exportedMetadata = JSON.parse(archive.readAsText('metadata.json'));
      expect(exportedMetadata.threads.length).toBeGreaterThan(0);
      const todayMdEntry = archive
        .getEntries()
        .find((item) => item.entryName.endsWith('river-again.md'));
      expect(todayMdEntry).toBeTruthy();
      expect(archive.readAsText(todayMdEntry.entryName)).toContain('## Threads');
    } else {
      await expect(card.getByTestId('threads-empty')).toContainText(/No past entries/i);
    }
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('carries the last open question onto the next page', async () => {
  const userDataDir = makeUserDataDir();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayDate = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(yesterday.getDate()).padStart(2, '0')}`;

  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date: yesterdayDate, title: 'Yesterday', body: BODY });
  vault.saveReflection(yesterdayDate, 'What did the quiet leave behind?');
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    const carried = page.locator('.carried-card');
    await expect(carried).toBeVisible();
    await expect(carried).toContainText('What did the quiet leave behind?');

    // It is only borrowed: dismissing it leaves the rail without it.
    await carried.getByRole('button', { name: 'Let it go' }).click();
    await expect(carried).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('saves and revisits a reflection answer on the page', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const question = 'What did the quiet leave behind?';
  const firstAnswer = 'It left a little more room to breathe.';
  const secondAnswer = 'It left room for a slower evening.';

  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date: today, title: 'Today', body: BODY });
  vault.saveReflection(today, question);
  vault.close();

  let { app, page, errors } = await launchApp(userDataDir);
  try {
    const companion = page.locator('.companion-card');
    await expect(companion.locator('.reflection-quote:not(.is-streaming)')).toContainText(
      question
    );
    await companion.getByRole('button', { name: 'Write an answer' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.reflection-answer-question')).toContainText(question);
    await dialog.getByLabel('Your answer').fill(firstAnswer);
    await dialog.getByRole('button', { name: 'Save reflection' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.toast-success')).toContainText('Reflection saved');

    // Return to the writing page before reading the nested section.
    await page.mouse.move(760, 420);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);
    const reflections = page.locator('.page-reflections');
    await expect(reflections).toBeVisible();
    await expect(reflections.locator('.page-reflection-question')).toContainText(question);
    await expect(reflections.locator('.page-reflection-answer')).toContainText(firstAnswer);

    const stored = await page.evaluate(async (date) => {
      const response = await window.lichen.vault.get(date);
      return response.data.entry;
    }, today);
    expect(stored.reflections).toHaveLength(1);
    expect(stored.reflections[0].answer).toBe(firstAnswer);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
  }

  ({ app, page, errors } = await launchApp(userDataDir));
  try {
    await page.mouse.move(760, 420);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);
    const reflections = page.locator('.page-reflections');
    await expect(reflections.locator('.page-reflection-answer')).toContainText(firstAnswer);
    await reflections.getByRole('button', { name: 'Edit answer' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Your answer')).toHaveValue(firstAnswer);
    await dialog.getByLabel('Your answer').fill(secondAnswer);
    await dialog.getByRole('button', { name: 'Update reflection' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.toast-success')).toContainText('Reflection updated');

    await expect(reflections.locator('.page-reflection')).toHaveCount(1);
    await expect(reflections.locator('.page-reflection-answer')).toContainText(secondAnswer);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('deletes a page after confirmation', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;

  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date: today, title: 'Temporary page', body: BODY });
  vault.applyMetadata(today, {
    summary: 'A quiet page kept for a moment.',
    tags: ['moss', 'rain'],
    mood: 6,
    primary_emotion: 'quiet',
    source: 'model'
  });
  vault.applyPalette(today, {
    hex_colors: ['#9dc3bb', '#cfe0d8', '#e9e3d2'],
    vibe_name: 'soothed',
    fallback: false
  });
  vault.saveReflection(today, 'What did the quiet leave behind?');
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    // A saved palette now draws the full accent frame around the page.
    await expect(page.locator('.editor-card').first()).toHaveClass(/has-accent/);
    const deleteButton = page.locator('.delete-page');
    await expect(deleteButton).toBeVisible();
    await deleteButton.click();

    let dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Delete this page?');
    await expect(dialog).toContainText('Temporary page');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByLabel('Entry title')).toHaveValue('Temporary page');

    await page.locator('.delete-page').click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Delete page' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.toast-success')).toContainText('Page deleted');
    await expect(page.getByLabel('Entry title')).toHaveValue('');
    await expect(page.getByLabel('Journal entry')).toHaveValue('');

    const stored = await page.evaluate(async (date) => {
      const response = await window.lichen.vault.get(date);
      return response.data.entry;
    }, today);
    expect(stored).toBeNull();
    await expect(page.locator('.entry-row', { hasText: 'Temporary page' })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('enters and leaves minimal writing mode', async () => {
  test.setTimeout(60_000);
  const userDataDir = makeUserDataDir();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const question = 'What did the quiet leave behind?';

  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date: today, title: 'Minimal page', body: BODY });
  vault.saveReflection(today, question);
  vault.saveReflectionAnswer(today, question, 'Room to breathe.');
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    const shell = page.locator('.app-shell');
    await expect(shell).not.toHaveClass(/is-minimal/);

    await page.getByRole('button', { name: 'Enter minimal writing mode' }).click();
    await expect(shell).toHaveClass(/is-minimal/);
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(page.locator('.companion-pane')).toBeHidden();
    await expect(page.locator('.editor-head')).toBeHidden();
    await expect(page.locator('.editor-foot')).toBeHidden();
    await expect(page.locator('.page-reflections')).toBeHidden();
    await expect(page.locator('.security-badge')).toBeHidden();
    await expect(page.locator('.settings-toggle')).toBeHidden();
    await expect(page.getByLabel('Entry title')).toBeVisible();
    await expect(page.getByLabel('Journal entry')).toBeVisible();

    // The privacy page-turn still works when leaving the app window in minimal mode.
    await page.mouse.move(760, 420);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);
    await page.evaluate(() =>
      document.documentElement.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))
    );
    await expect(page.locator('.page-flip')).toHaveClass(/is-covered/, { timeout: 5000 });
    await page.mouse.move(760, 420);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);

    await page.keyboard.press('Escape');
    await expect(shell).not.toHaveClass(/is-minimal/);
    await expect(page.locator('.sidebar')).toBeVisible();

    await page.getByRole('button', { name: 'Enter minimal writing mode' }).click();
    await expect(shell).toHaveClass(/is-minimal/);
    await page.getByRole('button', { name: 'Leave minimal writing mode' }).click();
    await expect(shell).not.toHaveClass(/is-minimal/);
    await expect(page.locator('.sidebar')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('rail admits when a reading fell back locally', async () => {
  test.setTimeout(60_000);
  const userDataDir = makeUserDataDir();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;

  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date: today, title: 'Today', body: BODY });
  vault.applyMetadata(today, {
    summary: BODY,
    tags: ['moss', 'rain'],
    mood: null,
    primary_emotion: 'reflective',
    anchors: [],
    source: 'fallback'
  });
  vault.applyPalette(today, {
    hex_colors: ['#6c7480', '#9aa2ad', '#dfe2e6'],
    vibe_name: 'low cloud',
    fallback: true
  });
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    const thisPage = page.locator('.this-page-card');
    await expect(thisPage.locator('.page-note')).toContainText(
      "The companion couldn't finish reading this page."
    );
    await expect(thisPage.locator('.page-vibe-note')).toContainText('preset colors');
    await expect(thisPage.locator('.page-empty')).toContainText('Not set');

    // Recovery routes into the reading ritual rather than duplicating it.
    await thisPage.getByRole('button', { name: 'Read again' }).click();
    await expect(page.locator('.overview-pane')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('rail shows the last three weeks and older pages', async () => {
  test.setTimeout(60_000);
  const userDataDir = makeUserDataDir();
  const isoDay = (date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate()
    ).padStart(2, '0')}`;
  const daysAgo = (count) => {
    const date = new Date();
    date.setDate(date.getDate() - count);
    return isoDay(date);
  };
  const shiftMonthClamp = (months) => {
    const now = new Date();
    const day = now.getDate();
    const target = new Date(now.getFullYear(), now.getMonth() + months, 1, 12);
    const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate();
    target.setDate(Math.min(day, lastDay));
    return isoDay(target);
  };
  const today = isoDay(new Date());
  const threeDaysAgo = daysAgo(3);
  const monthAgo = shiftMonthClamp(-1);
  const yearAgo = shiftMonthClamp(-12);

  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date: today, title: 'Today', body: BODY });
  vault.applyMetadata(today, {
    summary: 'Moss after rain.',
    mood: 7,
    primary_emotion: 'hopeful',
    tags: ['moss', 'river'],
    anchors: ['The moss by the river was bright after the rain.'],
    source: 'model'
  });
  vault.applyPalette(today, {
    hex_colors: ['#7d8f6a', '#a8b79a', '#e4e8d8'],
    vibe_name: 'river hush'
  });
  vault.saveEntry({ date: threeDaysAgo, title: 'Older', body: 'A grey afternoon by the window.' });
  vault.applyMetadata(threeDaysAgo, { mood: 4, primary_emotion: 'tired' });
  vault.applyPalette(threeDaysAgo, {
    hex_colors: ['#6c7480', '#9aa2ad', '#dfe2e6'],
    vibe_name: 'low cloud'
  });
  vault.saveEntry({ date: monthAgo, title: 'A month ago', body: 'The same walk, a different mood.' });
  vault.saveEntry({ date: yearAgo, title: 'A year ago', body: 'The first page of the year.' });
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    const weather = page.locator('.weather-block');
    await expect(weather).toBeVisible();
    await expect(weather.locator('.weather-tick')).toHaveCount(21);
    await expect(weather.locator('.weather-caption')).toContainText('2 of 21 days');

    const thisPage = page.locator('.this-page-card');
    await expect(thisPage).toContainText('hopeful');
    await expect(thisPage).toContainText('moss');
    await expect(thisPage).toContainText('river hush');
    await expect(thisPage.locator('.page-anchor')).toHaveCount(1);
    await expect(thisPage.locator('.page-anchor')).toContainText('moss by the river');
    await expect(thisPage.locator('.page-note')).toHaveCount(0);
    await expect(thisPage.locator('.page-mood-value')).toContainText(/7\s*\/\s*10/);

    await thisPage.getByRole('button', { name: 'Raise mood by one' }).click();
    await expect(thisPage.locator('.page-mood-value')).toContainText(/8\s*\/\s*10/);

    const older = page.locator('.on-this-day');
    await expect(older).toContainText('A month ago');
    await expect(older).toContainText('A year ago');
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('Finish page reads a page before any reflection has loaded the model', async () => {
  test.setTimeout(120_000);
  if (!hasCompanionModel()) {
    test.skip();
    return;
  }
  const userDataDir = makeUserDataDir();
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await page.getByRole('button', { name: /Start writing/ }).click();
    await page.getByLabel('Entry title').fill('First read');
    await page
      .getByLabel('Journal entry')
      .fill(
        'The rain stopped and the garden smelled of moss and iron. I felt tired, then quietly relieved.'
      );
    await expect(page.locator('.page-front .save-state')).toContainText(/Saved at|Saved locally/);

    await page.getByRole('button', { name: 'Finish page' }).click();
    await expect(page.getByRole('heading', { name: 'Your page is complete.' })).toBeVisible({
      timeout: 120_000
    });
    await expect(page.locator('.overview-warning')).toHaveCount(0);

    const entry = await page.evaluate(async () => {
      const now = new Date();
      const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
        now.getDate()
      ).padStart(2, '0')}`;
      const response = await window.lichen.vault.get(date);
      return response.data.entry;
    });
    expect(entry.summary).toBeTruthy();
    expect(entry.primaryEmotion).toBeTruthy();
    expect(entry.mood).toBeGreaterThanOrEqual(1);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('preferences change the palette, page-turn, and motion and persist', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  let { app, page, errors } = await launchApp(userDataDir);
  try {
    await page.getByRole('button', { name: /Start writing/ }).click();
    await page.getByLabel('Entry title').fill('Preferences');
    await page.getByLabel('Journal entry').fill(BODY);
    await expect(page.locator('.page-front .save-state')).toContainText(/Saved at|Saved locally/);

    await page.getByRole('button', { name: 'Open settings' }).click();
    await expect(page.getByRole('heading', { name: 'Appearance & comfort' })).toBeVisible();

    await page.getByRole('button', { name: /River/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'river');
    const riverBackground = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    );
    expect(riverBackground).toBe('#e9edee');

    await page.getByRole('checkbox', { name: /Flip the page when you step away/ }).uncheck();
    await page.getByRole('checkbox', { name: /Reduce motion/ }).check();
    await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
    await page.getByRole('button', { name: 'Done' }).click();

    await page.evaluate(() =>
      document.documentElement.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))
    );
    await page.waitForTimeout(900);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);
    expect(errors).toEqual([]);

    await app.close();
    ({ app, page, errors } = await launchApp(userDataDir));
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'river');
    await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');

    await page.getByRole('button', { name: 'Open settings' }).click();
    await expect(
      page.getByRole('checkbox', { name: /Flip the page when you step away/ })
    ).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Reduce motion/ })).toBeChecked();
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('the page turns private when the pointer leaves and returns on hover or typing', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await page.getByRole('button', { name: /Start writing/ }).click();
    await page.getByLabel('Entry title').fill('Private page');
    await page.getByLabel('Journal entry').fill(BODY);
    await expect(page.locator('.page-front .save-state')).toContainText(/Saved at|Saved locally/);

    // Moving to the sidebar or companion rail inside the window keeps the page open.
    await page.getByLabel('Search journal entries').click();
    await page.waitForTimeout(600);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);

    // Leaving the app window covers the page.
    await page.evaluate(() =>
      document.documentElement.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))
    );
    await expect(page.locator('.page-flip')).toHaveClass(/is-covered/);

    await page.mouse.move(700, 400);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);
    await expect(page.getByLabel('Journal entry')).toHaveValue(BODY);

    await page.getByLabel('Journal entry').click();
    await page.evaluate(() =>
      document.documentElement.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))
    );
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);
    await page.waitForTimeout(5000);
    await expect(page.locator('.page-flip')).toHaveClass(/is-covered/);

    await page.keyboard.type('x');
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);
    await expect(page.getByLabel('Journal entry')).toHaveValue(`${BODY}x`);

    // Locking page-flip prevents mouseleave from flipping/covering the page.
    const lockButton = page.getByTestId('page-flip-lock');
    await expect(lockButton).toHaveAccessibleName('Lock page from auto-flipping');
    await expect(lockButton).toHaveAttribute('aria-pressed', 'false');
    await expect(lockButton).toHaveAttribute('title', /switching apps/);
    await lockButton.click();
    await expect(lockButton).toHaveAccessibleName('Lock page from auto-flipping');
    await expect(lockButton).toHaveAttribute('aria-pressed', 'true');
    await expect(lockButton).toHaveAttribute('title', /Page locked open/);
    await page.evaluate(() =>
      document.documentElement.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))
    );
    await page.waitForTimeout(600);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);

    // Unlocking restores auto-flip on mouseleave.
    await lockButton.click();
    await expect(lockButton).toHaveAccessibleName('Lock page from auto-flipping');
    await expect(lockButton).toHaveAttribute('aria-pressed', 'false');
    await page.evaluate(() =>
      document.documentElement.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))
    );
    await expect(page.locator('.page-flip')).toHaveClass(/is-covered/);
    await page.mouse.move(700, 400);
    await expect(page.locator('.page-flip')).not.toHaveClass(/is-covered/);

    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('adds a page from a photo without replacing existing words', async () => {
  test.setTimeout(240_000);
  const ocrModel = path.join(ROOT, 'models', 'MiniCPM-OCR-1_0-Q4_K_M.gguf');
  const ocrProjector = path.join(ROOT, 'models', 'mmproj-model-f16-4x.gguf');
  const ocrBinary = path.join(
    ROOT,
    'vendor',
    'llama',
    `${process.platform}-${process.arch}`,
    process.platform === 'win32' ? 'llama-mtmd-cli.exe' : 'llama-mtmd-cli'
  );
  test.skip(
    !fs.existsSync(ocrModel) || !fs.existsSync(ocrProjector) || !fs.existsSync(ocrBinary),
    'OCR model and runtime are not installed'
  );

  const userDataDir = makeUserDataDir();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date: today, title: 'Existing page', body: 'Existing words.' });
  vault.close();

  const fixture = path.join(ROOT, 'tests', 'fixtures', 'ocr-journal-page.png');
  const hasJev =
    fs.existsSync(path.join(ROOT, 'models', 'MiniCPM-OCR-Jev-Q4_K_M.gguf')) &&
    fs.existsSync(path.join(ROOT, 'models', 'mmproj-model-f16.gguf'));
  const beforeTemp = new Set(
    fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('lichen-crop-'))
  );
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, fixture);

    await page.getByRole('button', { name: 'Add a page from a photo' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Add a handwritten or printed page' })
    ).toBeVisible();
    await expect(page.getByText('This day already has words.', { exact: false })).toBeVisible();

    await page.getByRole('button', { name: 'Choose a photo' }).click();
    await expect(page.getByAltText('Selected page preview')).toBeVisible();
    await page.getByRole('button', { name: 'Read this page' }).click();

    const textarea = page.getByLabel('Check the words before saving');
    await expect(textarea).toHaveValue(/LICHEN|river/i, { timeout: 180_000 });

    const summary = page.getByTestId('photo-agent-summary');
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(/\d+ of \d+ sections read clearly/);
    await page.getByTestId('agent-trace-toggle').click();
    await expect(page.getByTestId('agent-trace-body')).toBeVisible();
    await expect(page.getByTestId('agent-trace-body')).toContainText(/Read the page/i);
    if (hasJev) {
      await expect(page.getByTestId('agent-trace-body')).toContainText(/extra accuracy check/i);
      await expect(page.getByTestId('agent-trace-body')).toContainText(/Section 1/);
      await expect(page.getByTestId('agent-trace-body')).toContainText(/\d+%/);
    }
    await expect(page.getByTestId('agent-trace-body')).toContainText(/Read using/i);

    const lingering = fs
      .readdirSync(os.tmpdir())
      .filter((name) => name.startsWith('lichen-crop-') && !beforeTemp.has(name));
    expect(lingering).toEqual([]);

    await page.getByRole('button', { name: 'Add to journal' }).click();

    await expect(
      page.getByText(/Photo text added below this page|Page added from photo/)
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Entry title')).toHaveValue('Existing page');
    const body = await page.getByLabel('Journal entry').inputValue();
    expect(body).toContain('Existing words.');
    expect(body).toMatch(/LICHEN JOURNAL/i);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('reads WebP page photos through the renderer fallback and clamps huge canvases', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const webpDir = path.join(userDataDir, 'webp-fixtures');
  fs.mkdirSync(webpDir, { recursive: true });
  const fixture = path.join(ROOT, 'tests', 'fixtures', 'ocr-journal-page.png');
  const large = path.join(webpDir, 'page-large.webp');
  const normal = path.join(webpDir, 'page-normal.webp');
  await sharp(fixture).resize(5500, 3850).webp({ quality: 88 }).toFile(large);
  await sharp(fixture).webp({ quality: 90 }).toFile(normal);

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await app.evaluate(
      ({ dialog }, paths) => {
        let next = 0;
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [paths[Math.min(next++, paths.length - 1)]]
        });
      },
      [large, normal]
    );

    await page.getByRole('button', { name: 'Add a page from a photo' }).click();
    await page.getByRole('button', { name: 'Choose a photo' }).click();
    await expect(page.getByAltText('Selected page preview')).toBeVisible();
    await expect(page.getByText('4096 × 2867')).toBeVisible();

    await page.getByRole('button', { name: 'Choose another photo' }).click();
    await expect(page.getByText('1000 × 700')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('shows targeted review crops, sketch notes, and trace in photo import', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const fixture = path.join(ROOT, 'tests', 'fixtures', 'ocr-journal-page.png');
  const cropDataUrl = `data:image/png;base64,${fs.readFileSync(fixture).toString('base64')}`;
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await app.evaluate(
      ({ dialog, ipcMain }, { filePath, sampleCrop }) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
        ipcMain.removeHandler('ocr:status');
        ipcMain.handle('ocr:status', async () => ({
          ok: true,
          data: {
            state: 'idle',
            runtimePresent: true,
            modelPresent: true,
            projectorPresent: true,
            backend: 'cpu'
          }
        }));
        ipcMain.removeHandler('ocr:recognize');
        ipcMain.handle('ocr:recognize', async () => {
          const text = 'LICHEN JOURNAL\nThe river after ruin.\nMoss and wet stone?';
          return {
            ok: true,
            data: {
              text,
              backend: 'cpu',
              fallback: false,
              notes: [],
              summary: {
                verified: 1,
                repaired: 1,
                needsReview: 2,
                visualNotes: 1,
                total: 4
              },
              regions: [
                {
                  index: 0,
                  text: 'LICHEN JOURNAL',
                  status: 'verified',
                  confidence: 0.96,
                  start: 0,
                  end: 14
                },
                {
                  index: 1,
                  text: 'The river after ruin.',
                  status: 'needs-review',
                  confidence: 0.42,
                  start: 15,
                  end: 36,
                  cropDataUrl: sampleCrop
                },
                {
                  index: 2,
                  text: 'Moss and wet stone?',
                  status: 'needs-review',
                  confidence: 0.61,
                  start: 37,
                  end: 56,
                  cropDataUrl: sampleCrop
                },
                {
                  index: 3,
                  text: '',
                  status: 'visual',
                  confidence: 0.2,
                  visualNote: 'A crescent moon sketched beside a fern.'
                }
              ],
              trace: {
                judge: 'jev',
                backend: 'cpu',
                fallback: false,
                stages: [
                  { id: 'parse', label: 'Read the page', detail: '56 characters · cpu' },
                  {
                    id: 'judge',
                    label: 'Checked each passage',
                    detail: '4 passages · second-check reader'
                  },
                  { id: 'heal', label: 'Repaired doubtful lines', detail: '1 re-read line' }
                ],
                regions: [
                  {
                    index: 0,
                    status: 'verified',
                    score: 0.96,
                    attempts: [{ label: 'original', source: 'jev', score: 0.96 }]
                  },
                  {
                    index: 1,
                    status: 'needs-review',
                    score: 0.71,
                    attempts: [
                      { label: 'original', source: 'jev', score: 0.42 },
                      { label: 'levels', source: 'jev', score: 0.71 }
                    ]
                  },
                  {
                    index: 2,
                    status: 'needs-review',
                    score: 0.68,
                    attempts: [{ label: 'original', source: 'jev', score: 0.68 }]
                  },
                  {
                    index: 3,
                    status: 'visual',
                    score: null,
                    attempts: []
                  }
                ]
              }
            }
          };
        });
      },
      { filePath: fixture, sampleCrop: cropDataUrl }
    );

    await page.getByRole('button', { name: 'Add a page from a photo' }).click();
    await page.getByRole('button', { name: 'Choose a photo' }).click();
    await page.getByRole('button', { name: 'Read this page' }).click();

    const processedAlert = page.getByTestId('photo-processed-alert');
    await expect(processedAlert).toBeVisible();
    await expect(processedAlert).toHaveText(/Image processed — \d+ words? ready to review below\./);
    await expect(page.locator('.toast')).toHaveCount(0);
    await expect
      .poll(() =>
        page.locator('.photo-modal-body').evaluate((el) => el.scrollTop)
      )
      .toBeGreaterThan(0);

    const summary = page.getByTestId('photo-agent-summary');
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(
      '1 of 4 sections read clearly · 1 fixed automatically · 1 sketch described · 2 lines to double-check'
    );

    const reviewRegions = page.getByTestId('ocr-review-region');
    await expect(reviewRegions).toHaveCount(2);
    await expect(page.getByTestId('ocr-review-crop')).toHaveCount(2);
    await expect(page.getByTestId('ocr-review-crop').first()).toBeVisible();

    await reviewRegions.first().click();
    const textarea = page.getByLabel('Check the words before saving');
    const selected = await textarea.evaluate((el) =>
      el.value.slice(el.selectionStart, el.selectionEnd)
    );
    expect(selected).toBe('The river after ruin.');

    await textarea.fill('LICHEN JOURNAL\nThe river after rain.\nMoss and wet stone?');
    await expect(page.getByTestId('ocr-visual-notes')).toContainText(
      'A crescent moon sketched beside a fern.'
    );
    const addSketchBtn = page.getByTestId('ocr-visual-note-add');
    await addSketchBtn.click();
    await expect(addSketchBtn).toHaveText('Caption added');
    await expect(textarea).toHaveValue(/Drawing: A crescent moon sketched beside a fern\./);

    await page.getByTestId('agent-trace-toggle').click();
    await expect(page.getByTestId('agent-trace-body')).toBeVisible();
    await expect(page.getByTestId('agent-trace-body')).toContainText(/extra accuracy check/i);
    await expect(page.getByTestId('agent-trace-body')).toContainText(/Section 1/);
    await expect(page.getByTestId('agent-trace-body')).toContainText(/96% · clear/);
    await expect(page.getByTestId('agent-trace-body')).toContainText(
      /42% → 71% \(adjusted lighting\) · double-check/
    );
    await expect(page.getByTestId('agent-trace-body')).toContainText(/sketch described/);

    await page.getByRole('button', { name: 'Add to journal' }).click();
    await expect(page.getByText(/Page added from photo/)).toBeVisible({ timeout: 20_000 });
    const body = await page.getByLabel('Journal entry').inputValue();
    expect(body).toContain('The river after rain.');
    expect(body).toContain('Drawing: A crescent moon sketched beside a fern.');
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('shows optional verification and vision assets in vault settings', async () => {
  test.setTimeout(60_000);
  const userDataDir = makeUserDataDir();
  const { app, page, errors } = await launchApp(userDataDir);
  try {
    await page.getByRole('button', { name: 'Open settings' }).click();
    await page.getByRole('tab', { name: 'Smart features' }).click();
    await expect(
      page.getByRole('heading', { name: 'Extra handwriting accuracy (optional)' })
    ).toBeVisible();
    for (const id of ['visionProjector', 'jevJudge', 'jevProjector']) {
      await expect(page.getByTestId(`model-asset-${id}`)).toBeVisible();
    }
    if (
      fs.existsSync(path.join(ROOT, 'models', 'MiniCPM-OCR-Jev-Q4_K_M.gguf')) &&
      fs.existsSync(path.join(ROOT, 'models', 'mmproj-model-f16.gguf'))
    ) {
      await expect(page.getByTestId('model-asset-jevJudge')).toHaveAttribute('data-state', 'ready');
      await expect(page.getByTestId('model-asset-jevProjector')).toHaveAttribute(
        'data-state',
        'ready'
      );
    }
    if (
      fs.existsSync(path.join(ROOT, 'models', 'MiniCPM-V-4_7-1B-Q4_K_M.gguf')) &&
      fs.existsSync(path.join(ROOT, 'models', 'mmproj-v47-f16-4x.gguf'))
    ) {
      await expect(page.getByTestId('model-asset-visionProjector')).toHaveAttribute(
        'data-state',
        'ready'
      );
    }
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});


test('offers model setup on first run and keeps journaling available', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const modelDir = fs.mkdtempSync(path.join(ROOT, '.e2e-models-'));
  const { app, page, errors } = await launchApp(userDataDir, {
    LICHEN_MODEL_DIR: modelDir
  }, { dismissModelSetup: false });
  try {
    // First-run lands directly on the blank journal page without blocking setup.
    await expect(page.getByTestId('model-setup')).toHaveCount(0);
    await page.getByRole('button', { name: /Start writing/ }).click();
    await page.getByLabel('Entry title').fill('Offline first');
    await page.getByLabel('Journal entry').fill(BODY);
    await expect(page.locator('.page-front .save-state')).toContainText(/Saved at|Saved locally/);

    await page.getByRole('button', { name: 'Set up smart features' }).click();
    const setup = page.getByTestId('model-setup');
    await expect(setup).toBeVisible();
    await expect(page.getByTestId('model-setup-intro')).toContainText(/download/i);
    await page.getByTestId('model-setup-not-now').click();
    await expect(setup).toHaveCount(0);

    await page.getByRole('button', { name: 'Open settings' }).click();
    await page.getByRole('tab', { name: 'Smart features' }).click();
    await page.locator('.settings-disclosure summary').click();
    for (const id of ['companion', 'ocrModel', 'ocrProjector']) {
      await expect(page.getByTestId(`model-asset-${id}`)).toHaveAttribute('data-state', 'missing');
    }
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(modelDir, { recursive: true, force: true });
  }
});


test('downloads the model setup queue and installs verified files', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const modelDir = fs.mkdtempSync(path.join(ROOT, '.e2e-models-'));
  const bodies = {
    '/companion': Buffer.from('companion-model-'.repeat(200)),
    '/ocr': Buffer.from('ocr-model-'.repeat(200)),
    '/projector': Buffer.from('projector-'.repeat(200))
  };
  const { server, base } = await startModelServer(bodies);
  const manifest = [
    {
      id: 'companion',
      label: 'Writing companion',
      file: 'MiniCPM-V-4_7-1B-Q4_K_M.gguf',
      bytes: bodies['/companion'].length,
      sha256: crypto.createHash('sha256').update(bodies['/companion']).digest('hex'),
      url: `${base}/companion`
    },
    {
      id: 'ocrModel',
      label: 'Photo & handwriting reader',
      file: 'MiniCPM-OCR-1_0-Q4_K_M.gguf',
      bytes: bodies['/ocr'].length,
      sha256: crypto.createHash('sha256').update(bodies['/ocr']).digest('hex'),
      url: `${base}/ocr`
    },
    {
      id: 'ocrProjector',
      label: 'Photo reader visual data',
      file: 'mmproj-model-f16-4x.gguf',
      bytes: bodies['/projector'].length,
      sha256: crypto.createHash('sha256').update(bodies['/projector']).digest('hex'),
      url: `${base}/projector`
    }
  ];

  const { app, page, errors } = await launchApp(userDataDir, {
    LICHEN_MODEL_DIR: modelDir,
    LICHEN_MODEL_TEST_MANIFEST: JSON.stringify(manifest)
  }, { dismissModelSetup: false });
  try {
    await page.getByRole('button', { name: 'Set up smart features' }).click();
    const setup = page.getByTestId('model-setup');
    await expect(setup).toBeVisible({ timeout: 30_000 });
    await expect(setup).toHaveAttribute('data-state', 'setup');
    await expect(setup).not.toContainText(/GGUF|Hugging Face|OCR/i);
    await page.getByTestId('model-setup-primary').click();
    await expect(setup).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
    expect(fs.readFileSync(path.join(modelDir, manifest[0].file))).toEqual(bodies['/companion']);
    expect(fs.readFileSync(path.join(modelDir, manifest[1].file))).toEqual(bodies['/ocr']);
    expect(fs.readFileSync(path.join(modelDir, manifest[2].file))).toEqual(bodies['/projector']);

    await page.getByTestId('model-setup-primary').click();
    await expect(setup).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(modelDir, { recursive: true, force: true });
  }
});


test('developer reset clears all data or keeps models with mock entries', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const modelDir = fs.mkdtempSync(path.join(ROOT, '.e2e-models-'));
  const bodies = {
    '/companion': Buffer.from('companion-model-'.repeat(200)),
    '/ocr': Buffer.from('ocr-model-'.repeat(200)),
    '/projector': Buffer.from('projector-'.repeat(200))
  };
  const manifest = [
    {
      id: 'companion',
      label: 'Companion',
      file: 'MiniCPM-V-4_7-1B-Q4_K_M.gguf',
      bytes: bodies['/companion'].length,
      sha256: crypto.createHash('sha256').update(bodies['/companion']).digest('hex'),
      url: 'https://example.invalid/companion'
    },
    {
      id: 'ocrModel',
      label: 'Photo reader',
      file: 'MiniCPM-OCR-1_0-Q4_K_M.gguf',
      bytes: bodies['/ocr'].length,
      sha256: crypto.createHash('sha256').update(bodies['/ocr']).digest('hex'),
      url: 'https://example.invalid/ocr'
    },
    {
      id: 'ocrProjector',
      label: 'Vision projector',
      file: 'mmproj-model-f16-4x.gguf',
      bytes: bodies['/projector'].length,
      sha256: crypto.createHash('sha256').update(bodies['/projector']).digest('hex'),
      url: 'https://example.invalid/projector'
    }
  ];
  for (const asset of manifest) {
    const body =
      asset.id === 'companion'
        ? bodies['/companion']
        : asset.id === 'ocrModel'
          ? bodies['/ocr']
          : bodies['/projector'];
    fs.writeFileSync(path.join(modelDir, asset.file), body);
  }
  fs.writeFileSync(
    path.join(userDataDir, 'settings.json'),
    JSON.stringify({
      version: 1,
      compute: {
        mode: 'gpu',
        choiceMade: true,
        verified: true,
        backend: 'vulkan',
        lastError: null,
        updatedAt: '2026-11-11T00:00:00.000Z'
      }
    })
  );

  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  vault.saveEntry({ date: today, title: 'Existing entry', body: 'Existing words.' });
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir, {
    LICHEN_MODEL_DIR: modelDir,
    LICHEN_MODEL_TEST_MANIFEST: JSON.stringify(manifest)
  }, { dismissModelSetup: false });
  try {
    const freshButton = page.getByRole('button', { name: 'Reset app (developer tool)' });
    const mockButton = page.getByRole('button', { name: 'Reset app with mock data (developer tool)' });
    await expect(freshButton).toBeVisible();
    await expect(mockButton).toBeVisible();
    await expect(page.getByTestId('model-setup')).toHaveCount(0);

    await mockButton.click();
    await expect(page.getByRole('heading', { name: 'Reset and load mock data?' })).toBeVisible();
    await page.getByRole('button', { name: 'Reset and load mock data', exact: true }).click();
    await expect(page.getByLabel('Entry title')).toHaveValue('The pace of the cedar bench', {
      timeout: 30_000
    });
    await expect(page.getByText('Existing entry')).toHaveCount(0);
    await expect(page.getByTestId('model-setup')).toHaveCount(0);
    for (const asset of manifest) {
      expect(fs.existsSync(path.join(modelDir, asset.file))).toBe(true);
    }
    const keptSettings = JSON.parse(fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf8'));
    expect(keptSettings.compute).toMatchObject({
      mode: 'gpu',
      choiceMade: true,
      verified: true,
      backend: 'vulkan'
    });

    await page.getByRole('button', { name: 'Enter minimal writing mode' }).click();
    await expect(page.locator('.header-dev-tools')).toBeHidden();
    await page.getByRole('button', { name: 'Leave minimal writing mode' }).click();
    await expect(page.locator('.header-dev-tools')).toBeVisible();

    await freshButton.click();
    await expect(page.getByRole('heading', { name: 'Reset the app?' })).toBeVisible();
    await page.getByRole('button', { name: 'Reset everything', exact: true }).click();
    await expect(
      page.getByText('A quiet place to put your day into words.', { exact: false })
    ).toBeVisible({ timeout: 30_000 });
    for (const asset of manifest) {
      expect(fs.existsSync(path.join(modelDir, asset.file))).toBe(false);
    }
    const capabilities = computeCapabilities(process.platform, process.arch);
    const resetSettings = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf8')
    );
    expect(resetSettings.compute).toMatchObject({
      mode: capabilities.canChooseGpu ? capabilities.defaultMode : capabilities.fixedMode,
      choiceMade: !capabilities.canChooseGpu,
      verified: false,
      backend: null,
      lastError: null
    });

    await app.close();
    const checkVault = new Vault({
      dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
      appVersion: 'test'
    });
    checkVault.init();
    expect(checkVault.getStats().entryCount).toBe(0);
    checkVault.close();
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(modelDir, { recursive: true, force: true });
  }
});

test('paginates the sidebar timeline and resets page when searching', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  for (let i = 0; i < 14; i += 1) {
    const day = String(1 + i).padStart(2, '0');
    vault.saveEntry({
      date: `2026-08-${day}`,
      title: `Entry ${i + 1}`,
      body: i === 2 ? 'Special lantern memory on page three.' : `Journal entry body number ${i + 1}.`
    });
  }
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    const pagination = page.getByTestId('timeline-pagination');
    const pageStatus = page.getByTestId('timeline-page-status');
    await expect(pagination).toBeVisible();
    await expect(pageStatus).toHaveAttribute('role', 'status');
    await expect(pageStatus).toHaveAttribute('aria-live', 'polite');
    await expect(pageStatus).toHaveAttribute('aria-atomic', 'true');
    await expect(pageStatus).toHaveText('1–10 of 14');
    await expect(page.locator('.timeline .entry-row')).toHaveCount(10);
    await expect(page.locator('.timeline .entry-row').first()).toContainText('Entry 14');

    const nextBtn = pagination.getByRole('button', { name: 'Next timeline page' });
    const prevBtn = pagination.getByRole('button', { name: 'Previous timeline page' });
    await expect(prevBtn).toBeDisabled();
    await nextBtn.click();

    await expect(pageStatus).toHaveText('11–14 of 14');
    await expect(page.locator('.timeline .entry-row')).toHaveCount(4);
    await expect(page.locator('.timeline .entry-row').last()).toContainText('Entry 1');
    await expect(nextBtn).toBeDisabled();

    // Searching resets back to page 1 and hides pagination when results fit on one page.
    await page.getByLabel('Search journal entries').fill('lantern');
    await expect(page.locator('.timeline .entry-row')).toHaveCount(1);
    await expect(page.locator('.timeline .entry-row').first()).toContainText('Entry 3');
    await expect(pagination).toHaveCount(0);

    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(pageStatus).toHaveText('1–10 of 14');
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('does not advance or leave Next enabled on a duplicate-only recent page', async () => {
  test.setTimeout(90_000);
  const userDataDir = makeUserDataDir();
  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'test'
  });
  vault.init();
  const start = new Date(2026, 7, 1, 12, 0, 0);
  for (let i = 0; i < 201; i += 1) {
    const d = new Date(start.getTime() - i * 86_400_000);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    vault.saveEntry({
      date,
      title: `Entry ${i + 1}`,
      body: `Journal entry number ${i + 1}.`
    });
  }
  vault.close();

  const { app, page, errors } = await launchApp(userDataDir);
  try {
    const pagination = page.getByTestId('timeline-pagination');
    const pageStatus = page.getByTestId('timeline-page-status');
    const nextBtn = pagination.getByRole('button', { name: 'Next timeline page' });

    await expect(pageStatus).toHaveText('1–10 of 201');
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('vault:list');
      ipcMain.handle('vault:list', async () => ({
        ok: true,
        data: {
          entries: [
            {
              date: '2026-08-01',
              title: 'Entry 1',
              excerpt: 'Journal entry number 1.',
              mood: null,
              primaryEmotion: null,
              palette: null,
              wordCount: 4,
              tags: []
            }
          ]
        }
      }));
    });

    for (let click = 0; click < 19; click += 1) {
      await nextBtn.click();
    }
    await expect(pageStatus).toHaveText('191–200 of 201');
    await expect(nextBtn).toBeEnabled();

    await nextBtn.click();
    await expect(pageStatus).toHaveText('191–200 of 201');
    await expect(nextBtn).toBeDisabled();
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
