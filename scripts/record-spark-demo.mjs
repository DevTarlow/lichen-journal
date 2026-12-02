import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'demo-assets');
const MODELS_DIR = path.join(ROOT, 'models');
const WIDTH = 1920;
const HEIGHT = 1080;
const ZOOM_FACTOR = 1.25;
const END_CARD_SEC = 8.0;
const CROSSFADE_SEC = 0.6;

const { Vault } = require('../src/main/db.js');
const { seedMockJournal, dateForOffset } = require('../src/main/dev-mock-data.js');

function nowSec() {
  return performance.now() / 1000;
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function renderCaptionPng(filePath, { badge, title, subtitle }) {
  const badgeW = Math.max(180, Math.round(badge.length * 9.2 + 34));
  const textX = 178 + badgeW + 22;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <defs>
      <filter id="shadow" x="-5%" y="-15%" width="110%" height="145%">
        <feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#131d17" flood-opacity="0.34"/>
      </filter>
    </defs>
    <g filter="url(#shadow)">
      <rect x="148" y="968" width="1624" height="88" rx="18" fill="#1D2B23" fill-opacity="0.94" stroke="#97AD8F" stroke-opacity="0.48" stroke-width="1.5"/>
      <rect x="172" y="995" width="${badgeW}" height="34" rx="17" fill="#4F6B52"/>
      <text x="${172 + badgeW / 2}" y="1017" text-anchor="middle" font-family="Lato, Liberation Sans, DejaVu Sans, sans-serif" font-size="13.5" font-weight="700" letter-spacing="1.1" fill="#F5F1E6">${escapeXml(badge)}</text>
      <text x="${textX}" y="1007" font-family="Lato, Liberation Sans, DejaVu Sans, sans-serif" font-size="22.5" font-weight="700" fill="#FAF7F0">${escapeXml(title)}</text>
      <text x="${textX}" y="1036" font-family="Lato, Liberation Sans, DejaVu Sans, sans-serif" font-size="16" font-weight="400" fill="#C6D5C0">${escapeXml(subtitle)}</text>
    </g>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(filePath);
}

async function renderEndCardPng(filePath) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <defs>
      <radialGradient id="bg" cx="50%" cy="42%" r="68%">
        <stop offset="0%" stop-color="#FCFBF7"/>
        <stop offset="100%" stop-color="#EAE3D3"/>
      </radialGradient>
      <filter id="cardShadow" x="-5%" y="-5%" width="110%" height="115%">
        <feDropShadow dx="0" dy="14" stdDeviation="24" flood-color="#223227" flood-opacity="0.10"/>
      </filter>
    </defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
    <rect x="64" y="56" width="${WIDTH - 128}" height="${HEIGHT - 112}" rx="32" fill="#FAF8F3" fill-opacity="0.72" stroke="#9BB094" stroke-opacity="0.45" stroke-width="2" filter="url(#cardShadow)"/>

    <!-- Lichen emblem -->
    <g transform="translate(888, 162) scale(0.140625)">
      <rect width="1024" height="1024" rx="224" fill="#f3eee1" stroke="#c8d2bf" stroke-width="18"/>
      <circle cx="512" cy="512" r="356" fill="#4f6b52"/>
      <circle cx="512" cy="512" r="332" fill="none" stroke="#8fa583" stroke-width="3" opacity="0.45"/>
      <g fill="#dce4d4">
        <ellipse cx="512" cy="334" rx="100" ry="184" transform="rotate(0 512 512)" opacity="0.26"/>
        <ellipse cx="512" cy="334" rx="100" ry="184" transform="rotate(45 512 512)" opacity="0.17"/>
        <ellipse cx="512" cy="334" rx="100" ry="184" transform="rotate(90 512 512)" opacity="0.26"/>
        <ellipse cx="512" cy="334" rx="100" ry="184" transform="rotate(135 512 512)" opacity="0.17"/>
        <ellipse cx="512" cy="334" rx="100" ry="184" transform="rotate(180 512 512)" opacity="0.26"/>
        <ellipse cx="512" cy="334" rx="100" ry="184" transform="rotate(225 512 512)" opacity="0.17"/>
        <ellipse cx="512" cy="334" rx="100" ry="184" transform="rotate(270 512 512)" opacity="0.26"/>
        <ellipse cx="512" cy="334" rx="100" ry="184" transform="rotate(315 512 512)" opacity="0.17"/>
      </g>
      <circle cx="512" cy="512" r="112" fill="#f3eee1"/>
      <circle cx="512" cy="512" r="58" fill="#4f6b52"/>
    </g>

    <text x="960" y="395" text-anchor="middle" font-family="Bitstream Charter, Liberation Serif, DejaVu Serif, serif" font-size="76" font-weight="700" fill="#233429">Lichen Journal</text>
    <text x="960" y="454" text-anchor="middle" font-family="Lato, Liberation Sans, DejaVu Sans, sans-serif" font-size="28" font-weight="500" fill="#4F6B52">Open-Source (GPL-3.0)  ·  Private Daily Writing on Your Device</text>

    <rect x="370" y="514" width="1180" height="72" rx="36" fill="#1E2C24"/>
    <text x="960" y="559" text-anchor="middle" font-family="Lato, Liberation Sans, DejaVu Sans, sans-serif" font-size="25" font-weight="700" fill="#F5F1E6">Built for OpenBMB MiniCPM Spark Program S2 (On-Device Agent Challenge)</text>

    <rect x="430" y="626" width="1060" height="66" rx="14" fill="#EFECE2" stroke="#C7D3BF" stroke-width="1.5"/>
    <text x="960" y="667" text-anchor="middle" font-family="Liberation Mono, DejaVu Sans Mono, monospace" font-size="24" font-weight="700" fill="#2E4537">MiniCPM-OCR 1.0  ·  MiniCPM-OCR Jev  ·  MiniCPM-V 4.7 1B</text>

    <text x="960" y="766" text-anchor="middle" font-family="Lato, Liberation Sans, DejaVu Sans, sans-serif" font-size="25" font-weight="500" fill="#3B4F42">Reusable local agent patterns in docs/AGENT_PATTERN.md</text>
    <text x="960" y="814" text-anchor="middle" font-family="Liberation Mono, DejaVu Sans Mono, monospace" font-size="21" font-weight="400" fill="#5D7463">github.com/DevTarlow/lichen-journal</text>

    <text x="960" y="924" text-anchor="middle" font-family="Lato, Liberation Sans, DejaVu Sans, sans-serif" font-size="18" font-weight="400" letter-spacing="1.6" fill="#6D7F71">ZERO CLOUD  ·  ZERO TELEMETRY  ·  SINGLE SQLITE VAULT  ·  LOCAL VULKAN / METAL / CPU</text>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(filePath);
}

function createRecorder(page, framesDir) {
  fs.mkdirSync(framesDir, { recursive: true });
  const frames = [];
  const speedRanges = [];
  const marks = new Map();
  let cdp = null;
  let recording = false;
  let startTs = 0;
  let endTs = 0;
  let frameIndex = 0;
  let activeRange = null;

  async function captureManualFrame() {
    if (!recording) return;
    try {
      const buf = await page.screenshot({ type: 'png', animations: 'allow' });
      const ts = nowSec();
      frameIndex += 1;
      const file = path.join(framesDir, `frame-${String(frameIndex).padStart(6, '0')}.png`);
      fs.writeFileSync(file, buf);
      frames.push({ file, ts });
    } catch {
      // Best-effort anchor frame.
    }
  }

  return {
    async start() {
      cdp = await page.context().newCDPSession(page);
      recording = true;
      startTs = nowSec();
      marks.set('start', startTs);
      await captureManualFrame();

      cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
        const ts = nowSec();
        try {
          await cdp.send('Page.screencastFrameAck', { sessionId });
        } catch {
          // Ignore ack errors during teardown.
        }
        if (!recording) return;
        frameIndex += 1;
        const file = path.join(framesDir, `frame-${String(frameIndex).padStart(6, '0')}.png`);
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
        frames.push({ file, ts });
      });

      await cdp.send('Page.startScreencast', {
        format: 'png',
        maxWidth: WIDTH,
        maxHeight: HEIGHT,
        everyNthFrame: 1
      });
    },

    mark(name) {
      const ts = nowSec();
      marks.set(name, ts);
      return ts;
    },

    beginSpinner() {
      if (activeRange) return;
      activeRange = { start: nowSec(), end: null };
    },

    endSpinner() {
      if (!activeRange) return;
      activeRange.end = nowSec();
      if (activeRange.end > activeRange.start) {
        speedRanges.push(activeRange);
      }
      activeRange = null;
    },

    async stop() {
      if (activeRange) this.endSpinner();
      await captureManualFrame();
      endTs = nowSec();
      marks.set('end', endTs);
      recording = false;
      if (cdp) {
        try {
          await cdp.send('Page.stopScreencast');
        } catch {
          // Ignore stop errors.
        }
        try {
          await cdp.detach();
        } catch {
          // Ignore detach errors.
        }
        cdp = null;
      }
      return { frames, speedRanges, marks, startTs, endTs };
    }
  };
}

function overlapDuration(a0, a1, ranges) {
  let total = 0;
  for (const r of ranges) {
    const s = Math.max(a0, r.start);
    const e = Math.min(a1, r.end);
    if (e > s) total += e - s;
  }
  return total;
}

function remapTimestamp(t, origin, ranges, spinnerSpeed) {
  if (t <= origin) return 0;
  const spin = overlapDuration(origin, t, ranges);
  const normal = Math.max(0, t - origin - spin);
  return normal + spin / spinnerSpeed;
}

async function launchDemoApp(userDataDir) {
  const app = await electron.launch({
    args: [
      `--user-data-dir=${userDataDir}`,
      '--disable-gpu',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--no-sandbox',
      '.'
    ],
    cwd: ROOT,
    env: {
      ...process.env,
      LICHEN_USER_DATA_DIR: userDataDir,
      LICHEN_MODEL_DIR: MODELS_DIR,
      LICHEN_COMPUTE_MODE: 'gpu',
      LICHEN_DEVTOOLS: '0',
      LICHEN_ENABLE_GPU: '0',
      ELECTRON_OZONE_PLATFORM_HINT: 'x11'
    }
  });

  const page = await app.firstWindow();
  await page.waitForSelector('.app-header', { timeout: 60_000 });

  await app.evaluate(
    ({ BrowserWindow }, { width, height, zoom }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win) {
        win.setResizable(true);
        win.setContentSize(width, height);
        win.webContents.setZoomFactor(zoom);
        win.center();
      }
    },
    { width: WIDTH, height: HEIGHT, zoom: ZOOM_FACTOR }
  );
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });

  // Disable privacy page-turn and select clean light theme.
  await page.evaluate(() => {
    try {
      const key = 'lichen.preferences';
      const raw = window.localStorage.getItem(key);
      const prefs = raw ? JSON.parse(raw) : {};
      window.localStorage.setItem(key, JSON.stringify({ ...prefs, pageTurn: false }));
      window.localStorage.setItem('lichen.theme', 'light');
    } catch {
      // Best-effort preference setup.
    }
  });
  await page.reload();
  await page.waitForSelector('.app-header', { timeout: 60_000 });
  await app.evaluate(
    ({ BrowserWindow }, { zoom }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win) win.webContents.setZoomFactor(zoom);
    },
    { zoom: ZOOM_FACTOR }
  );
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(450);

  return { app, page };
}

async function smoothScroll(locator, top) {
  await locator.evaluate((el, targetTop) => {
    el.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, top);
}

async function recordFullDemo(photoPath) {
  console.log(`\n[spark-demo] Launching Lichen Journal with photo=${path.basename(photoPath)}...`);
  const userDataDir = makeTempDir('lichen-spark-user-');
  const workDir = makeTempDir('lichen-spark-work-');
  const framesDir = path.join(workDir, 'frames');

  // Seed 11-entry DEMO_SEED_ENTRIES with Today unfinished.
  const now = new Date();
  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'demo'
  });
  vault.init();
  seedMockJournal(vault, { now, finishToday: false, withThreads: false });
  vault.close();

  const photoDateIso = dateForOffset(now, -3); // Empty day in DEMO_SEED_ENTRIES
  const { app, page } = await launchDemoApp(userDataDir);

  let recording = null;
  let timingLog = {};
  try {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, photoPath);

    await page.getByLabel('Entry title').waitFor({ state: 'visible', timeout: 30_000 });

    const recorder = createRecorder(page, framesDir);
    await recorder.start();

    // =========================================================================
    // SCENE 1 — Opening & Air-Gap Privacy (~26s)
    // =========================================================================
    recorder.mark('s1_open');
    await page.waitForTimeout(5200);

    // Open Settings -> Appearance (scroll to Video card toggle ON)
    await page.getByRole('button', { name: 'Open settings' }).click();
    await page.getByRole('heading', { name: 'Settings' }).waitFor({ state: 'visible' });
    await page.waitForTimeout(1300);
    const settingsBody = page.locator('.settings-modal .modal-body');
    const settingsScrollH = await settingsBody.evaluate((el) => el.scrollHeight);
    await smoothScroll(settingsBody, settingsScrollH);
    await page.waitForTimeout(3600);

    // Smart features tab (pinned MiniCPM models installed)
    recorder.mark('s1_vault_gpu');
    await page.getByRole('tab', { name: 'Smart features' }).click();
    await page.waitForTimeout(1800);
    const featScrollH = await settingsBody.evaluate((el) => el.scrollHeight);
    await smoothScroll(settingsBody, Math.min(340, featScrollH));
    await page.waitForTimeout(3800);

    // Backup & data tab (single SQLite vault path)
    await page.getByRole('tab', { name: 'Backup & data' }).click();
    await page.waitForTimeout(1000);
    await smoothScroll(settingsBody, 310);
    await page.waitForTimeout(4200);

    // Privacy & about tab -> Test offline protection live
    await page.getByRole('tab', { name: 'Privacy & about' }).click();
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Test offline protection' }).click();
    await page.getByText('Passed. Outbound network connections are blocked.').waitFor({
      state: 'visible',
      timeout: 15_000
    });
    await page.waitForTimeout(3800);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.waitForTimeout(800);

    // =========================================================================
    // SCENE 2 — Self-Healing Photo Intake Agent (~39s)
    // =========================================================================
    recorder.mark('s2_photo_start');
    await page.getByRole('button', { name: 'Add a page from a photo' }).click();
    await page.getByRole('heading', { name: 'Add a handwritten or printed page' }).waitFor({
      state: 'visible',
      timeout: 15_000
    });
    await page.waitForTimeout(1000);

    // Set page date to 3 days ago so Today's entry stays clean for Scene 3.
    await page.locator('#photo-date').fill(photoDateIso);
    await page.waitForTimeout(700);

    // Choose photo and preview.
    await page.getByRole('button', { name: 'Choose a photo' }).click();
    await page.getByAltText('Selected page preview').waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(2400);

    // Click "Read this page" live on RTX 3060 GPU.
    const ocrStarted = nowSec();
    await page.getByRole('button', { name: 'Read this page' }).click();
    await page.locator('.photo-reading').waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(300);
    recorder.beginSpinner();

    const photoTextarea = page.getByLabel('Check the words before saving');
    await photoTextarea.waitFor({ state: 'visible', timeout: 240_000 });
    recorder.endSpinner();
    timingLog.photoIntakeSec = +(nowSec() - ocrStarted).toFixed(2);
    console.log(`[spark-demo] Photo intake live GPU duration: ${timingLog.photoIntakeSec}s`);

    recorder.mark('s2_photo_reveal');
    const photoModalBody = page.locator('.photo-modal-body');
    await page.waitForTimeout(1000);

    const reviewList = page.getByTestId('ocr-review-list');
    const hasReviewList = await reviewList.isVisible().catch(() => false);
    const photoSummary = await page
      .getByTestId('photo-agent-summary')
      .textContent()
      .catch(() => '');
    console.log(`[spark-demo] Photo summary="${photoSummary}" hasReviewList=${hasReviewList}`);

    if (hasReviewList) {
      await reviewList.scrollIntoViewIfNeeded();
      await page.waitForTimeout(3800);
      await page.getByTestId('ocr-review-region').first().click();
      await page.waitForTimeout(1800);
    } else {
      await page.getByTestId('photo-agent-summary').scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(3800);
    }

    // Open "Show check details" and hold 6.5s so Jev score, repair steps & GPU backend are clear.
    const photoTraceToggle = page.getByTestId('agent-trace-toggle');
    await photoTraceToggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await photoTraceToggle.click();
    const photoTraceBody = page.getByTestId('agent-trace-body');
    await photoTraceBody.waitFor({ state: 'visible', timeout: 10_000 });
    timingLog.photoTrace = (await photoTraceBody.textContent()).replace(/\s+/g, ' ').trim();
    console.log(`[spark-demo] Photo trace="${timingLog.photoTrace}"`);

    const photoScrollH = await photoModalBody.evaluate((el) => el.scrollHeight);
    await smoothScroll(photoModalBody, photoScrollH);
    await page.waitForTimeout(6500);

    // Click "Add to journal" to append cleanly to that day's page.
    await page.getByRole('button', { name: 'Add to journal' }).click();
    await page
      .getByText(/Page added from photo|Photo text added below this page/)
      .waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(4200);

    // =========================================================================
    // SCENE 3 — Grounded Past Echoes Agent (~44s)
    // =========================================================================
    recorder.mark('s3_echoes_start');
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.waitForFunction(
      () => {
        const input = document.querySelector('input[aria-label="Entry title"]');
        return input && /cedar bench/i.test(input.value || '');
      },
      { timeout: 15_000 }
    );
    await page.waitForTimeout(3400);

    // Click "Finish page" live on RTX 3060 GPU.
    const finishStarted = nowSec();
    await page.getByRole('button', { name: 'Finish page' }).click();
    await page.locator('.overview-reading').waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(300);
    recorder.beginSpinner();

    await page.locator('.overview-settled').waitFor({ state: 'visible', timeout: 180_000 });
    recorder.endSpinner();
    timingLog.finishPageSec = +(nowSec() - finishStarted).toFixed(2);
    console.log(`[spark-demo] Finish page live GPU duration: ${timingLog.finishPageSec}s`);

    const overviewPane = page.locator('.overview-pane');
    await overviewPane.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.waitForTimeout(3400);

    // Show interactive review controls: adjust Mood (+1) and pick a Page color swatch.
    const moodPlus = page.getByTestId('overview-mood-plus');
    if (await moodPlus.isEnabled().catch(() => false)) {
      await moodPlus.click();
      await page.waitForTimeout(2200);
    }
    const swatches = page.locator('.overview-tile-swatches .palette-swatch');
    const swatchCount = await swatches.count();
    if (swatchCount > 0) {
      await swatches.nth(swatchCount > 1 ? 1 : 0).click();
      await page.waitForTimeout(2400);
    }

    // Scroll to Past echoes card and click "Find past echoes" live.
    recorder.mark('s3_grounding');
    const threadsCard = page.getByTestId('threads-card');
    const findEchoesBtn = threadsCard.getByRole('button', { name: 'Find past echoes' });
    await findEchoesBtn.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1000);

    const echoesStarted = nowSec();
    await findEchoesBtn.click();
    await page.waitForTimeout(250);
    recorder.beginSpinner();

    await threadsCard
      .locator('[data-testid="threads-links"], [data-testid="threads-empty"]')
      .first()
      .waitFor({ state: 'visible', timeout: 180_000 });
    recorder.endSpinner();
    timingLog.pastEchoesSec = +(nowSec() - echoesStarted).toFixed(2);
    timingLog.verifiedLinks = await threadsCard.locator('[data-testid="threads-links"] li').count();
    console.log(
      `[spark-demo] Find past echoes live GPU duration: ${timingLog.pastEchoesSec}s (links=${timingLog.verifiedLinks})`
    );

    // Pause ~5.5s on the verified past-entry links with verbatim quotes & reflection question.
    await threadsCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(5500);

    // Click "Show check details" and hold 7.0s so SQLite/FTS5 tool calls & grounding verification are crystal clear.
    const threadsTraceToggle = threadsCard.getByTestId('agent-trace-toggle');
    await threadsTraceToggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await threadsTraceToggle.click();
    const threadsTraceBody = threadsCard.getByTestId('agent-trace-body');
    await threadsTraceBody.waitFor({ state: 'visible', timeout: 10_000 });
    timingLog.echoesTrace = (await threadsTraceBody.textContent()).replace(/\s+/g, ' ').trim();
    console.log(`[spark-demo] Echoes trace="${timingLog.echoesTrace}"`);

    const overviewScrollH = await overviewPane.evaluate((el) => el.scrollHeight);
    await smoothScroll(overviewPane, overviewScrollH);
    await page.waitForTimeout(7000);

    // =========================================================================
    // SCENE 4 — Wrap-Up (~7.5s live + 8.0s End Card = ~15s)
    // =========================================================================
    recorder.mark('s4_wrap');
    await page.getByRole('button', { name: 'Back to page' }).first().click();
    await page.waitForTimeout(7500);

    recording = await recorder.stop();
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }

  // ===========================================================================
  // Encode Master + Overlays + End Card -> YouTube & Social MP4s
  // ===========================================================================
  const { frames, speedRanges, marks, startTs, endTs } = recording;
  frames.sort((a, b) => a.ts - b.ts);

  const rawIntervals = [];
  for (let i = 0; i < frames.length; i += 1) {
    const t0 = i === 0 ? Math.min(startTs, frames[i].ts) : frames[i].ts;
    const t1 = i + 1 < frames.length ? frames[i + 1].ts : Math.max(endTs, frames[i].ts + 0.04);
    const dt = Math.max(0.005, t1 - t0);
    rawIntervals.push({ file: frames[i].file, t0, t1: t0 + dt });
  }

  const originTs = rawIntervals[0].t0;
  const rawTotal = rawIntervals.reduce((acc, seg) => acc + (seg.t1 - seg.t0), 0);
  const rawSpinner = rawIntervals.reduce(
    (acc, seg) => acc + overlapDuration(seg.t0, seg.t1, speedRanges),
    0
  );
  const rawNormal = rawTotal - rawSpinner;

  // Target total final video = 112–120s (inside 105–125s), including END_CARD_SEC - CROSSFADE_SEC.
  const addedEndSec = END_CARD_SEC - CROSSFADE_SEC;
  const maxLiveSec = 121.0 - addedEndSec; // ~114.6s
  const targetLiveSec = 116.0 - addedEndSec; // ~109.6s
  let spinnerSpeed = 1.0;
  if (rawTotal > maxLiveSec && rawSpinner > 1.0) {
    const desiredSpinner = Math.max(4.0, targetLiveSec - rawNormal);
    spinnerSpeed = Math.max(1.15, rawSpinner / desiredSpinner);
  }

  const concatLines = [];
  let liveOutSec = 0;
  for (const seg of rawIntervals) {
    const segDur = seg.t1 - seg.t0;
    const spinPart = overlapDuration(seg.t0, seg.t1, speedRanges);
    const normalPart = Math.max(0, segDur - spinPart);
    const outDur = Math.max(0.01, normalPart + spinPart / spinnerSpeed);
    liveOutSec += outDur;
    concatLines.push(`file '${seg.file.replace(/'/g, "'\\''")}'`);
    concatLines.push(`duration ${outDur.toFixed(4)}`);
  }
  const lastFile = rawIntervals[rawIntervals.length - 1].file;
  concatLines.push(`file '${lastFile.replace(/'/g, "'\\''")}'`);

  const concatPath = path.join(workDir, 'concat.txt');
  fs.writeFileSync(concatPath, concatLines.join('\n') + '\n');

  const mt = (name) => remapTimestamp(marks.get(name), originTs, speedRanges, spinnerSpeed);
  const tS1Open = mt('s1_open');
  const tS1Vault = mt('s1_vault_gpu');
  const tS2Start = mt('s2_photo_start');
  const tS2Reveal = mt('s2_photo_reveal');
  const tS3Start = mt('s3_echoes_start');
  const tS3Ground = mt('s3_grounding');
  const tS4Wrap = mt('s4_wrap');

  const captions = [
    {
      id: 'c1a',
      start: tS1Open + 0.6,
      end: tS1Vault - 0.3,
      badge: '01 · AIR-GAP PRIVACY',
      title: 'Lichen Journal — 100% local, air-gapped desktop journal powered by OpenBMB MiniCPM',
      subtitle: 'Private daily writing · Everything stays on your computer · No accounts, no cloud'
    },
    {
      id: 'c1b',
      start: tS1Vault + 0.2,
      end: tS2Start - 0.3,
      badge: '01 · LOCAL VAULT & GPU',
      title: 'Zero cloud · Zero telemetry · Single SQLite vault · RTX 3060 GPU + CPU fallback',
      subtitle: 'Pinned OpenBMB MiniCPM weights · Verified outbound network protection'
    },
    {
      id: 'c2a',
      start: tS2Start + 0.4,
      end: tS2Reveal - 0.2,
      badge: '02 · AGENT 1 — PHOTO INTAKE',
      title: 'Agent 1: Self-Healing Photo Intake (MiniCPM-OCR 1.0 → Loopback Jev → V 4.7 Vision)',
      subtitle: 'Handwritten page read privately in memory — photo is never saved to the vault'
    },
    {
      id: 'c2b',
      start: tS2Reveal + 0.2,
      end: tS3Start - 0.4,
      badge: '02 · SELF-HEALING VERIFICATION',
      title: 'Low-confidence lines auto-repair & surface a crop strip for human eyes',
      subtitle: 'Loopback Jev scores every passage · V 4.7 escalates faint lines on GPU'
    },
    {
      id: 'c3a',
      start: tS3Start + 0.4,
      end: tS3Ground - 0.3,
      badge: '03 · AGENT 2 — PAST ECHOES',
      title: 'Agent 2: Grounded Past Echoes (MiniCPM-V 4.7 1B + Read-Only SQLite/FTS5 Tools)',
      subtitle: 'Single-screen page summary with Mood, Themes & Page colors — never writes your body'
    },
    {
      id: 'c3b',
      start: tS3Ground + 0.2,
      end: tS4Wrap - 0.3,
      badge: '03 · DETERMINISTIC GROUNDING',
      title: 'Deterministic gatekeeper verifies every date & verbatim quote — zero hallucinated memories',
      subtitle: 'Read-only SQLite FTS5 search + exact sentence resolution from your local vault'
    },
    {
      id: 'c4a',
      start: tS4Wrap + 0.3,
      end: liveOutSec - 0.7,
      badge: '04 · OPEN-SOURCE & REUSABLE',
      title: 'Calm daily writing backed by verifiable on-device agents (GPL-3.0)',
      subtitle: 'Export Markdown + JSON anytime · Reusable patterns in docs/AGENT_PATTERN.md'
    }
  ];

  // Render crisp 1920x1080 transparent caption PNGs and End Card PNG.
  for (const cap of captions) {
    cap.file = path.join(workDir, `${cap.id}.png`);
    await renderCaptionPng(cap.file, cap);
  }
  const endCardPath = path.join(workDir, 'end-card.png');
  await renderEndCardPng(endCardPath);

  // Step 1: Assemble raw 1080p live footage without overlays first (clean CFR 30fps base).
  const baseLivePath = path.join(workDir, 'base-live.mp4');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatPath,
      '-vf',
      `fps=30,scale=${WIDTH}:${HEIGHT}:flags=lanczos,format=yuv420p`,
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '14',
      '-pix_fmt',
      'yuv420p',
      baseLivePath
    ],
    { stdio: 'pipe' }
  );

  const probeLive = Number.parseFloat(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', baseLivePath],
      { encoding: 'utf8' }
    ).trim()
  );

  // Step 2: Build single ffmpeg filtergraph to overlay faded captions & crossfade into End Card.
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const youtubePath = path.join(OUT_DIR, 'lichen-journal-demo-youtube.mp4');
  const socialPath = path.join(OUT_DIR, 'lichen-journal-demo-social.mp4');

  const inputArgs = [
    '-y',
    '-i',
    baseLivePath,
    '-framerate',
    '30',
    '-loop',
    '1',
    '-t',
    String(END_CARD_SEC),
    '-i',
    endCardPath
  ];
  for (const cap of captions) {
    inputArgs.push(
      '-framerate',
      '30',
      '-loop',
      '1',
      '-t',
      String(Math.ceil(probeLive) + 2),
      '-i',
      cap.file
    );
  }

  const filters = [];
  filters.push(`[0:v]fps=30,settb=1/30,setpts=PTS-STARTPTS,format=rgba[v0]`);
  filters.push(`[1:v]fps=30,settb=1/30,scale=${WIDTH}:${HEIGHT},format=yuv420p,setpts=PTS-STARTPTS[endcard]`);

  let cur = 'v0';
  captions.forEach((cap, idx) => {
    const inp = idx + 2;
    const st = Math.max(0, cap.start);
    const en = Math.min(probeLive - 0.3, cap.end);
    const fadeIn = 0.35;
    const fadeOut = 0.35;
    const fadeOutSt = Math.max(st + fadeIn, en - fadeOut);
    const ov = `ov${idx}`;
    const next = `v${idx + 1}`;
    filters.push(
      `[${inp}:v]fps=30,settb=1/30,format=rgba,fade=t=in:st=${st.toFixed(2)}:d=${fadeIn}:alpha=1,fade=t=out:st=${fadeOutSt.toFixed(2)}:d=${fadeOut}:alpha=1[${ov}]`
    );
    filters.push(`[${cur}][${ov}]overlay=0:0:shortest=1:enable='between(t,${st.toFixed(2)},${en.toFixed(2)})'[${next}]`);
    cur = next;
  });

  const xfadeOffset = Math.max(1, probeLive - CROSSFADE_SEC);
  filters.push(`[${cur}]fps=30,settb=1/30,format=yuv420p[liveyuv]`);
  filters.push(
    `[liveyuv][endcard]xfade=transition=fade:duration=${CROSSFADE_SEC}:offset=${xfadeOffset.toFixed(3)},format=yuv420p[finalv]`
  );

  const filterScriptPath = path.join(workDir, 'filters.txt');
  fs.writeFileSync(filterScriptPath, filters.join(';\n') + '\n');

  console.log(
    `[spark-demo] Compositing YouTube Master (live=${probeLive.toFixed(2)}s, spinnerSpeed=${spinnerSpeed.toFixed(2)}x, endCard=${END_CARD_SEC}s)...`
  );
  execFileSync(
    'ffmpeg',
    [
      ...inputArgs,
      '-/filter_complex',
      filterScriptPath,
      '-map',
      '[finalv]',
      '-r',
      '30',
      '-c:v',
      'libx264',
      '-preset',
      'slow',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      youtubePath
    ],
    { stdio: 'pipe' }
  );

  // Step 3: Encode X / Discord Native MP4 cleanly under 24 MB.
  const socialPresets = [
    { scale: '1920:1080', crf: '23', maxrate: '1300k', bufsize: '2600k' },
    { scale: '1280:720', crf: '24', maxrate: '1100k', bufsize: '2200k' }
  ];
  for (const preset of socialPresets) {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i',
        youtubePath,
        '-vf',
        `scale=${preset.scale}:flags=lanczos,format=yuv420p`,
        '-r',
        '30',
        '-c:v',
        'libx264',
        '-preset',
        'slow',
        '-crf',
        preset.crf,
        '-maxrate',
        preset.maxrate,
        '-bufsize',
        preset.bufsize,
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        socialPath
      ],
      { stdio: 'pipe' }
    );
    const sz = fs.statSync(socialPath).size;
    if (sz < 23.5 * 1024 * 1024) break;
  }

  const probeMeta = (file) =>
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name,r_frame_rate:format=duration,size', '-of', 'compact', file],
      { encoding: 'utf8' }
    ).trim();

  console.log('\n[spark-demo] DONE!');
  console.log('YouTube Master:', youtubePath);
  console.log(probeMeta(youtubePath));
  console.log('Social MP4:', socialPath);
  console.log(probeMeta(socialPath));
  console.log('Timings:', JSON.stringify({ ...timingLog, rawTotal: +rawTotal.toFixed(2), rawSpinner: +rawSpinner.toFixed(2), spinnerSpeed: +spinnerSpeed.toFixed(2) }));

  fs.rmSync(workDir, { recursive: true, force: true });
}

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('Build the renderer first: npm run build');
  }
  const preferred = path.join(ROOT, 'journal-test-2.webp');
  const fallback = path.join(ROOT, 'tests', 'fixtures', 'ocr-journal-page.png');
  const photoPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : fs.existsSync(preferred)
      ? preferred
      : fallback;
  await recordFullDemo(photoPath);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
