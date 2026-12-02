import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'demo-assets');
const MODELS_DIR = path.join(ROOT, 'models');
const VIEWPORT = { width: 1280, height: 800 };

const { Vault } = require('../src/main/db.js');
const { seedMockJournal } = require('../src/main/dev-mock-data.js');

function nowSec() {
  return performance.now() / 1000;
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createRecorder(page, framesDir) {
  fs.mkdirSync(framesDir, { recursive: true });
  const frames = [];
  const speedRanges = [];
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
      await captureManualFrame();

      cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
        const ts = nowSec();
        try {
          await cdp.send('Page.screencastFrameAck', { sessionId });
        } catch {
          // Session may already be closing.
        }
        if (!recording) return;
        frameIndex += 1;
        const file = path.join(framesDir, `frame-${String(frameIndex).padStart(6, '0')}.png`);
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
        frames.push({ file, ts });
      });

      await cdp.send('Page.startScreencast', {
        format: 'png',
        maxWidth: VIEWPORT.width,
        maxHeight: VIEWPORT.height,
        everyNthFrame: 1
      });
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
      recording = false;
      if (cdp) {
        try {
          await cdp.send('Page.stopScreencast');
        } catch {
          // Ignore stop errors during teardown.
        }
        try {
          await cdp.detach();
        } catch {
          // Ignore detach errors.
        }
        cdp = null;
      }
      return { frames, speedRanges, startTs, endTs };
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

function encodeClip({ name, frames, speedRanges, startTs, endTs, targetSec = 13.0, maxSec = 14.5 }) {
  if (!frames.length) {
    throw new Error(`No frames captured for ${name}`);
  }
  frames.sort((a, b) => a.ts - b.ts);

  // Build raw intervals for each captured frame.
  const rawIntervals = [];
  for (let i = 0; i < frames.length; i += 1) {
    const t0 = i === 0 ? Math.min(startTs, frames[i].ts) : frames[i].ts;
    const t1 = i + 1 < frames.length ? frames[i + 1].ts : Math.max(endTs, frames[i].ts + 0.04);
    const dt = Math.max(0.005, t1 - t0);
    rawIntervals.push({ file: frames[i].file, t0, t1: t0 + dt });
  }

  const rawTotal = rawIntervals.reduce((acc, seg) => acc + (seg.t1 - seg.t0), 0);
  const rawSpinner = rawIntervals.reduce(
    (acc, seg) => acc + overlapDuration(seg.t0, seg.t1, speedRanges),
    0
  );
  const rawNormal = rawTotal - rawSpinner;

  let spinnerSpeed = 1.0;
  if (rawTotal > maxSec && rawSpinner > 0.5) {
    const desiredSpinner = Math.max(1.5, targetSec - rawNormal);
    spinnerSpeed = Math.max(1.5, rawSpinner / desiredSpinner);
  }

  const concatLines = [];
  let remappedTotal = 0;
  for (const seg of rawIntervals) {
    const segDur = seg.t1 - seg.t0;
    const spinPart = overlapDuration(seg.t0, seg.t1, speedRanges);
    const normalPart = Math.max(0, segDur - spinPart);
    const outDur = Math.max(0.01, normalPart + spinPart / spinnerSpeed);
    remappedTotal += outDur;
    concatLines.push(`file '${seg.file.replace(/'/g, "'\\''")}'`);
    concatLines.push(`duration ${outDur.toFixed(4)}`);
  }
  // ffmpeg concat demuxer requires repeating the final file without duration.
  const lastFile = rawIntervals[rawIntervals.length - 1].file;
  concatLines.push(`file '${lastFile.replace(/'/g, "'\\''")}'`);

  const workDir = path.dirname(lastFile);
  const concatPath = path.join(workDir, 'concat.txt');
  fs.writeFileSync(concatPath, concatLines.join('\n') + '\n');

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const mp4Path = path.join(OUT_DIR, `${name}.mp4`);
  const gifPath = path.join(OUT_DIR, `${name}.gif`);
  const palettePath = path.join(workDir, 'palette.png');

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
      `fps=30,scale=${VIEWPORT.width}:${VIEWPORT.height}:flags=lanczos,format=yuv420p`,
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
      mp4Path
    ],
    { stdio: 'pipe' }
  );

  // Two-pass palette-optimized GIF under 10 MB.
  const gifPresets = [
    { width: 1280, fps: 12, colors: 256 },
    { width: 1080, fps: 12, colors: 256 },
    { width: 960, fps: 10, colors: 192 }
  ];
  for (const preset of gifPresets) {
    const vfBase = `fps=${preset.fps},scale=${preset.width}:-1:flags=lanczos`;
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i',
        mp4Path,
        '-vf',
        `${vfBase},palettegen=max_colors=${preset.colors}:stats_mode=diff`,
        palettePath
      ],
      { stdio: 'pipe' }
    );
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i',
        mp4Path,
        '-i',
        palettePath,
        '-lavfi',
        `${vfBase}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`,
        gifPath
      ],
      { stdio: 'pipe' }
    );
    const gifSize = fs.statSync(gifPath).size;
    if (gifSize < 9.5 * 1024 * 1024) break;
  }

  const probeRaw = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', mp4Path],
    { encoding: 'utf8' }
  ).trim();
  const durationSec = Number.parseFloat(probeRaw) || remappedTotal;
  const mp4Size = fs.statSync(mp4Path).size;
  const gifSize = fs.statSync(gifPath).size;

  console.log(
    `[demo] ${name}: raw=${rawTotal.toFixed(1)}s (spinner=${rawSpinner.toFixed(1)}s @ ${spinnerSpeed.toFixed(2)}x) -> final=${durationSec.toFixed(2)}s | mp4=${(mp4Size / 1024 / 1024).toFixed(2)} MB | gif=${(gifSize / 1024 / 1024).toFixed(2)} MB | frames=${frames.length}`
  );
  return { mp4Path, gifPath, durationSec, mp4Size, gifSize, rawTotal, rawSpinner, spinnerSpeed };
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

  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      win.setResizable(true);
      win.setContentSize(size.width, size.height);
      win.center();
    }
  }, VIEWPORT);
  await page.setViewportSize(VIEWPORT);

  // Disable privacy page-turn and select clean light theme before recording.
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
  await page.setViewportSize(VIEWPORT);
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(400);

  return { app, page };
}

async function smoothScroll(locator, top) {
  await locator.evaluate((el, targetTop) => {
    el.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, top);
}

async function recordClipPhotoIntake(photoPath, outName = 'clip-photo-intake') {
  console.log(`\n[demo] Recording Photo Intake (${path.basename(photoPath)} -> ${outName})...`);
  if (!fs.existsSync(photoPath)) {
    throw new Error(`Photo file not found: ${photoPath}`);
  }
  const userDataDir = makeTempDir('lichen-demo-clip1-');
  const framesDir = makeTempDir('lichen-frames-clip1-');

  // Seed vault with a few past entries (not today) so the workspace looks real and welcoming.
  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'demo'
  });
  vault.init();
  seedMockJournal(vault, { finishToday: false, withThreads: false });
  // Clear today's entry so photo intake creates a clean page for today.
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  vault.deleteEntry(todayIso);
  vault.close();

  const { app, page } = await launchDemoApp(userDataDir);
  try {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, photoPath);

    const recorder = createRecorder(page, framesDir);
    await recorder.start();

    // 1. Show clean workspace briefly, then open "Add a page from a photo".
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'Add a page from a photo' }).click();
    await page.getByRole('heading', { name: 'Add a handwritten or printed page' }).waitFor({
      state: 'visible',
      timeout: 15_000
    });
    await page.waitForTimeout(650);

    // 2. Choose journal-test-2.webp and show preview.
    await page.getByRole('button', { name: 'Choose a photo' }).click();
    await page.getByAltText('Selected page preview').waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(950);

    // 3. Click "Read this page" and record spinner wait for light speedup.
    await page.getByRole('button', { name: 'Read this page' }).click();
    await page.locator('.photo-reading').waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(400);
    recorder.beginSpinner();

    // Wait for review results.
    const textarea = page.getByLabel('Check the words before saving');
    await textarea.waitFor({ state: 'visible', timeout: 240_000 });
    recorder.endSpinner();

    const modalBody = page.locator('.photo-modal-body');

    // 4. Reveal review summary + clickable crop review card ("lines to double-check").
    await page.waitForTimeout(600);
    const reviewList = page.getByTestId('ocr-review-list');
    const hasReviewList = await reviewList.isVisible().catch(() => false);
    console.log(`[demo] Clip 1 hasReviewList=${hasReviewList}`);
    const summaryText = await page
      .getByTestId('photo-agent-summary')
      .textContent()
      .catch(() => '');
    console.log(`[demo] Clip 1 summary="${summaryText}"`);

    if (hasReviewList) {
      await reviewList.scrollIntoViewIfNeeded();
      await page.waitForTimeout(1400);
      // Click first crop card to demonstrate jump-to-line focus.
      const firstCrop = page.getByTestId('ocr-review-region').first();
      await firstCrop.click();
      await page.waitForTimeout(900);
    } else {
      await page.getByTestId('photo-agent-summary').scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(1500);
    }

    // 5. Open "Show check details" and hold ~3.2s with Jev score, repair steps, and GPU backend visible.
    const traceToggle = page.getByTestId('agent-trace-toggle');
    await traceToggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
    await traceToggle.click();
    const traceBody = page.getByTestId('agent-trace-body');
    await traceBody.waitFor({ state: 'visible', timeout: 10_000 });
    const traceText = await traceBody.textContent().catch(() => '');
    console.log(`[demo] Clip 1 trace="${traceText.replace(/\s+/g, ' ').trim()}"`);

    // Scroll modal body to bottom so the entire trace drawer is comfortably framed.
    const scrollHeight = await modalBody.evaluate((el) => el.scrollHeight);
    await smoothScroll(modalBody, scrollHeight);
    await page.waitForTimeout(3200);

    const recording = await recorder.stop();
    return encodeClip({
      name: outName,
      ...recording,
      targetSec: 13.0,
      maxSec: 14.5
    });
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(framesDir, { recursive: true, force: true });
  }
}

async function recordClipPastEchoes({ outName = 'clip-past-echoes', walkReviewSteps = false } = {}) {
  console.log(`\n[demo] Recording Past Echoes (${outName}, walkReviewSteps=${walkReviewSteps})...`);
  const userDataDir = makeTempDir('lichen-demo-clip2-');
  const framesDir = makeTempDir('lichen-frames-clip2-');

  // Seed isolated temp vault with the 11-entry DEMO_SEED_ENTRIES (today unfinished).
  const vault = new Vault({
    dbPath: path.join(userDataDir, 'vault', 'lichen_journal.sqlite'),
    appVersion: 'demo'
  });
  vault.init();
  seedMockJournal(vault, { finishToday: false, withThreads: false });
  vault.close();

  const { app, page } = await launchDemoApp(userDataDir);
  try {
    await page.getByLabel('Entry title').waitFor({ state: 'visible', timeout: 30_000 });
    const recorder = createRecorder(page, framesDir);
    await recorder.start();

    // 1. Show Today's unfinished entry ("The pace of the cedar bench").
    await page.waitForTimeout(walkReviewSteps ? 900 : 1000);

    // 2. Click "Finish page".
    await page.getByRole('button', { name: 'Finish page' }).click();
    await page.locator('.overview-reading').waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(350);
    recorder.beginSpinner();

    // Wait for single-screen summary (Mood, Themes, Page colors).
    await page.locator('.overview-settled').waitFor({ state: 'visible', timeout: 180_000 });
    recorder.endSpinner();

    const overviewPane = page.locator('.overview-pane');
    await overviewPane.evaluate((el) => {
      el.scrollTop = 0;
    });

    if (walkReviewSteps) {
      // Show summary quote, key lines, and tiles at the top.
      await page.waitForTimeout(1000);

      // Step through review controls: adjust Mood (+1 or leaf), then apply a Page color swatch.
      const moodPlus = page.getByTestId('overview-mood-plus');
      const moodMinus = page.getByTestId('overview-mood-minus');
      if (await moodPlus.isEnabled().catch(() => false)) {
        await moodPlus.click();
      } else if (await moodMinus.isEnabled().catch(() => false)) {
        await moodMinus.click();
      }
      await page.waitForTimeout(950);

      const swatches = page.locator('.overview-tile-swatches .palette-swatch');
      const swatchCount = await swatches.count();
      if (swatchCount > 0) {
        await swatches.nth(swatchCount > 1 ? 1 : 0).click();
        await page.waitForTimeout(950);
      }
    } else {
      await page.waitForTimeout(1800);
    }

    // 3. Scroll down to Past echoes card and click "Find past echoes".
    const threadsCard = page.getByTestId('threads-card');
    const findEchoesBtn = threadsCard.getByRole('button', { name: 'Find past echoes' });
    await findEchoesBtn.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await findEchoesBtn.click();
    await page.waitForTimeout(300);
    recorder.beginSpinner();

    // Wait for verified past-entry links.
    await threadsCard
      .locator('[data-testid="threads-links"], [data-testid="threads-empty"]')
      .first()
      .waitFor({ state: 'visible', timeout: 180_000 });
    recorder.endSpinner();

    const linksCount = await threadsCard.locator('[data-testid="threads-links"] li').count();
    console.log(`[demo] ${outName} verified links=${linksCount}`);

    // Scroll so Past echoes card & verified quotes are well-framed.
    await threadsCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(walkReviewSteps ? 1500 : 1800);

    // 4. Open "Show check details" and hold ~3.2s so SQLite/FTS5 tool calls & grounding verification are visible.
    const traceToggle = threadsCard.getByTestId('agent-trace-toggle');
    await traceToggle.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await traceToggle.click();
    const traceBody = threadsCard.getByTestId('agent-trace-body');
    await traceBody.waitFor({ state: 'visible', timeout: 10_000 });
    const traceText = await traceBody.textContent().catch(() => '');
    console.log(`[demo] ${outName} trace="${traceText.replace(/\s+/g, ' ').trim()}"`);

    const scrollHeight = await overviewPane.evaluate((el) => el.scrollHeight);
    await smoothScroll(overviewPane, scrollHeight);
    await page.waitForTimeout(3100);

    const recording = await recorder.stop();
    return encodeClip({
      name: outName,
      ...recording,
      targetSec: walkReviewSteps ? 13.8 : 13.2,
      maxSec: 14.8
    });
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(framesDir, { recursive: true, force: true });
  }
}

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('Build the renderer first: npm run build');
  }
  const arg = process.argv[2] || 'all';
  const photoPath = path.resolve(process.argv[3] || path.join(ROOT, 'journal-test-2.webp'));
  const clip1Name = process.argv[4] || 'clip-photo-intake';

  if (arg === 'all' || arg === 'clip1') {
    await recordClipPhotoIntake(photoPath, clip1Name);
  }
  if (arg === 'all' || arg === 'clip2') {
    await recordClipPastEchoes({
      outName: process.argv[3] && arg === 'clip2' ? process.argv[3] : 'clip-past-echoes',
      walkReviewSteps: false
    });
  }
  if (arg === 'clip2-review') {
    await recordClipPastEchoes({
      outName: process.argv[3] || 'clip-past-echoes-review',
      walkReviewSteps: true
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
