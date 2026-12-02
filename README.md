# Lichen Journal

> **Development status:** Lichen Journal is in active development. Features, storage details, and packaging may change before a stable release.

**Private daily writing. Everything stays on your device. No accounts, no cloud, no subscriptions.**

Lichen Journal is a local-first desktop journal built on SQLite (WAL + FTS5) and OpenBMB's on-device MiniCPM models. It pairs fast offline writing and search with a quiet local companion that reflects on your entries, reads handwritten pages from photos, and verifies every past-page link against your own vault.

![Lichen Journal, light theme](screenshots/lichen-light.png)

<p align="center">
  <img src="screenshots/lichen-dark.png" alt="Lichen Journal, after-writing overview" width="49%" />
  <img src="screenshots/lichen-settings.png" alt="Lichen Journal vault settings" width="49%" />
</p>

## Why it stays private

- **One local file.** Every entry lives in `vault/lichen_journal.sqlite` under your app data directory—easy to inspect, export, or erase.
- **Offline after setup.** Model weights are downloaded once from Hugging Face on first run (or imported from local files). After that, packaged builds block every HTTP(S), WebSocket, and DNS request at the Electron session layer. No telemetry, sync, accounts, remote fonts, or auto-updater.
- **A companion, not a ghostwriter.** **MiniCPM-V 4.7 1B** offers reflection questions, mood/theme metadata, color palettes, and grounded vault threads—it never writes into or overwrites your journal body.
- **Processor-first, video card optional.** Windows and Linux run on the CPU by default and can opt into Vulkan acceleration after a verified child-process probe; Apple Silicon uses Metal automatically. Any acceleration or model failure falls back cleanly and never blocks journaling.
- **Yours to export or purge.** Export everything as clean Markdown (YAML frontmatter) plus `metadata.json` in a ZIP archive, or wipe the database with two-step typed (`PURGE`) confirmation.

---

## How the closed-loop agents work

Instead of single-pass AI calls, both AI workflows close the loop on your device: the model proposes, a deterministic local check verifies, and only verified results reach the page. (Implementation details for Electron/Node developers live in [`docs/AGENT_PATTERN.md`](docs/AGENT_PATTERN.md).)

```text
Photo intake                                            Vault threads

photo (PNG/JPEG/WebP)                                    today's page
      │                                                        │
      ▼                                                        ▼
normalize -> 0600 temp copy                      MiniCPM-V 4.7 plans <=2 checks
      │                                                        │
      ▼                                                        ▼
MiniCPM-OCR 1.0 whole-page read                   read-only SQLite tools
      │                                           (search / mood arc / tag / sentences)
      ▼                                                        │
band detection + passage alignment                             ▼
      │                                           MiniCPM-V 4.7 proposes links + question
      ▼                                                        │
MiniCPM-OCR Jev scores each crop                               ▼
      │                                           deterministic grounding gate
 low score?                                                    │
      ├──► repair crop ─► OCR 1.0 re-read ─► re-score          ├──► date must exist, not today
      ├──► still low ──► MiniCPM-V 4.7 vision ─► re-score      ├──► sentence number must resolve
      └──► still low ──► crop strip shown to writer            └──► stored sentence replaces quote
      │                                                        │
      ▼                                                        ▼
editable text + "How the companion checked this"  <=2 verified past pages + 1 question
                                                               │
                                                               ▼
                                                  SQLite threads table, export, purge
```

- **Self-healing photo intake:** If a passage scores below `0.85` with **MiniCPM-OCR Jev** (served locally on `127.0.0.1` via `llama-server`), the agent repairs contrast/sharpness, retries OCR, and escalates stubborn lines or sketches to **MiniCPM-V 4.7** vision. Anything still doubtful is shown beside its temporary crop so you can fix just that line. All temporary crops are deleted before the dialog returns.
- **Grounded vault threads:** When you click **Look for threads**, the companion runs read-only SQLite/FTS5 queries, proposes up to two past-entry links, and passes through a deterministic gatekeeper that replaces every quote with the exact sentence stored in SQLite.
- **Quiet verification trace:** Both workflows tuck a collapsible **How the companion checked this** disclosure below the result so you can inspect Jev scores, retries, local SQLite checks, and hardware backend without cluttering daily writing.

---

## Key features

### Writing & privacy
- **Daily journal:** One page per local calendar day with auto-save, word/character counts, close-time flush, and single-page deletion.
- **Privacy page-turn & minimal mode:** Covers the page automatically when the pointer leaves, focus is lost, or you pause (visual cover, toggleable in Settings). Minimal mode hides sidebars and counters; press `Esc` to return.
- **Instant local search & calendar:** SQLite FTS5 prefix search with highlighted snippets, tag filters, monthly timeline, and a mood-colored calendar.

### Local companion & after-writing overview
- **Streaming reflection:** One open question per request across four lenses (*Gentle*, *Curious*, *Direct*, *In the body*), plus optional carry-forward of yesterday's unanswered question. Reflection answers are saved below the entry without touching the body.
- **Finish page & Review:** Walks through **Mood** (1–10 leaf scale), **Themes** (emotion, summary, tags, and grounded lines), **Palette** (3 swatches that tint the page), and **Overview** with interactive mood/palette tweaks and **Look for threads**.
- **Honest provenance:** Fallback readings and local tints are clearly labelled rather than disguised as model output.

### Photo page intake
- Import PNG, JPEG, or WebP photos of handwritten or printed pages and append reviewed text to any day without overwriting existing writing.
- With the optional verification/vision assets installed, passages are scored by Jev, repaired locally, escalated to V 4.7 vision, and sketches are offered as optional captions.

![First-run model setup](screenshots/lichen-model-setup.png)

![Add a page from a photo](screenshots/lichen-photo-import.png)

---

## Requirements & model setup

- **OS:** Windows 10/11 (x64), macOS 12+ (Intel or Apple Silicon), or Linux x64.
- **Memory:** 6 GB RAM minimum; 8 GB recommended (~0.8 GB for the companion, ~1.4 GB during OCR, ~1.5 GB while Jev verifies).
- **Disk:** ~0.6 GB for the app, ~2.1 GB for the three required models, and up to ~2.9 GB more for the three optional verification/vision assets.

No GGUF weights ship in the installer. First-run setup downloads the required models once from Hugging Face and verifies exact byte sizes and SHA-256 hashes (see [`models/README.md`](models/README.md) and [`src/main/model-catalog.js`](src/main/model-catalog.js)):

| Role | File | Required | Purpose |
| --- | --- | --- | --- |
| Companion | `MiniCPM-V-4_7-1B-Q4_K_M.gguf` | Yes | Reflections, metadata, palettes, Threads |
| Photo reader | `MiniCPM-OCR-1_0-Q4_K_M.gguf` | Yes | Whole-page and cropped OCR |
| Photo reader support | `mmproj-model-f16-4x.gguf` | Yes | OCR vision projector |
| Page vision support | `mmproj-v47-f16-4x.gguf` | Optional | V 4.7 re-reads & sketch captions |
| Second-check reader | `MiniCPM-OCR-Jev-Q4_K_M.gguf` | Optional | Loopback passage scoring (`0.0–1.0`) |
| Second-check support | `mmproj-model-f16.gguf` | Optional | Jev vision projector |

You can choose **Not now** during setup and still write, search, export, and purge offline, or point Settings at a folder of files you already downloaded.

---

## Quick start (development)

```bash
npm install
npm run ocr:runtime:fetch        # Download pinned llama.cpp b12909 runtimes
npm run model:fetch -- --all     # Download required + optional GGUF models into models/
npm run dev                      # Start Vite (127.0.0.1:5173) + Electron
```

On Linux systems with a `nosuid` mount or unconfigured `chrome-sandbox`, run:

```bash
ELECTRON_DISABLE_SANDBOX=1 npm run dev
```

When running from source, the header shows **Reset app** (wipes vault + models back to first-run setup) and **Reset + mock** (seeds 11 relative demo entries with today left unfinished for live **Finish page** and **Threads** testing). Set `LICHEN_DEVTOOLS=0` to hide them.

---

## Commands & verification

| Command | What it runs |
| --- | --- |
| `npm test` | Vitest unit & integration suite (vault, FTS, AI/OCR agents, Jev, compute fallback) |
| `npm run build` | Production Vite renderer bundle into `dist/` |
| `npm run test:e2e` | Playwright Electron E2E suite (use `xvfb-run -a` on headless Linux) |
| `npm run smoke:ai` / `smoke:ai:gpu` | Live companion reflection, metadata, and palette check (CPU / Vulkan) |
| `npm run smoke:ocr` / `smoke:jev` | Live OCR and Jev loopback scoring against `tests/fixtures/ocr-journal-page.png` |
| `npm run model:verify` | Verify sizes and SHA-256 hashes of GGUFs in `models/` |
| `npm run ocr:runtime:verify` | Verify bundled CPU and Vulkan `b12909` `llama-mtmd-cli` + `llama-server` binaries |
| `npm run screenshots` | Rebuild and refresh `screenshots/*.png` |
| `npm run dist:dir` / `npm run dist` | Build unpacked directory or OS installer/AppImage into `release/` |

Packaged self-test (verifies vault CRUD, AI, Threads, Photo Intake, air-gap network block, and purge against the unpacked binary):

```bash
npm run dist:dir
LICHEN_SELFTEST=1 LICHEN_MODEL_DIR="$PWD/models" release/linux-unpacked/lichen-journal --no-sandbox --disable-gpu
```

---

## Storage, export, and privacy boundaries

| Platform | Vault path (`vault/lichen_journal.sqlite`) |
| --- | --- |
| Windows | `%APPDATA%\Lichen Journal\vault\lichen_journal.sqlite` |
| macOS | `~/Library/Application Support/Lichen Journal/vault/lichen_journal.sqlite` |
| Linux | `${XDG_CONFIG_HOME:-~/.config}/Lichen Journal/vault/lichen_journal.sqlite` |

- **Export:** Saves a ZIP containing `README.txt`, `metadata.json` (entries, tags, reflection answers, palettes, provenance, and verified `threads`), and one Markdown file per day under `entries/`.
- **Purge:** Settings → *Clear all vault data* → type `PURGE` → confirm. Aborts active AI/OCR tasks, drops tables, unlinks WAL/SHM/DB files, and creates a clean vault.
- **Air-gap defense:** Packaged builds enable `host-resolver-rules=MAP * ~NOTFOUND`, cancel non-local session requests (`webRequest.onBeforeRequest`), enforce strict CSP, isolate preload via `contextIsolation: true` + `sandbox: true`, and run `node-llama-cpp` with `build: 'never'` and `skipDownload: true`. The only outbound HTTP path is the user-triggered Hugging Face downloader in the main process.
- **Honest limits:** The SQLite file is **not encrypted** at rest—rely on OS account security and full-disk encryption. One entry per local calendar day. The 1B companion is a reflective aid, not a therapist or diagnostic tool.

---

## Architecture

```text
src/main/index.js          Electron lifecycle, IPC handlers, close-time flush
src/main/security.js       Session request block, CSP/navigation hardening, offline probe
src/main/db.js             SQLite vault (WAL + FTS5), threads persistence, ZIP export, purge
src/main/ai.js             node-llama-cpp engine, serialized queue, minP=0 sampling
src/main/ai-agent.js       Bounded vault Threads loop & anchor matching
src/main/agent-tools.js    Read-only SQLite/FTS5 tools within prompt token budgets
src/main/ocr.js            Bundled llama-mtmd-cli runner with GPU->CPU fallback
src/main/ocr-agent.js      Parse -> Jev judge -> repair -> V 4.7 vision self-healing loop
src/main/jev-server.js     Loopback-only (127.0.0.1) llama-server supervisor for Jev
src/main/model-manager.js  Resumable, byte-capped, SHA-256 verified model downloader
src/renderer/              React 19 + Vite UI (Editor, Overview/Threads, PhotoImportModal)
docs/AGENT_PATTERN.md      Reusable local Jev OCR & grounded SQLite agent guide
```

---

## Troubleshooting

- **`SUID sandbox helper` error on Linux:** Run with `ELECTRON_DISABLE_SANDBOX=1 npm run dev` locally; packaged E2E tests pass `--no-sandbox` for CI.
- **Companion or photo reader missing:** Run `npm run model:fetch -- --all` and `npm run ocr:runtime:fetch`, or download/import models in Vault Settings.
- **Video card check falls back to processor:** The app keeps running on CPU automatically; you can retry in Settings → Preferences.
- **Install script warnings:** Run `npm install-scripts approve --all` (npm 11+) and `npm rebuild node-llama-cpp` if native binaries did not build.

---

## Attribution & License

Lichen Journal is open-source software licensed under **GPL-3.0-only** ([LICENSE](LICENSE)).

- **OpenBMB MiniCPM-V:** [GitHub](https://github.com/OpenBMB/MiniCPM-V) · [Hugging Face (`MiniCPM-V-4.7-1B-gguf`)](https://huggingface.co/openbmb/MiniCPM-V-4.7-1B-gguf) (Apache-2.0)
- **OpenBMB MiniCPM-OCR & Jev:** [GitHub](https://github.com/OpenBMB/MiniCPM-OCR) · [Hugging Face (`MiniCPM-OCR-1.0-gguf`)](https://huggingface.co/openbmb/MiniCPM-OCR-1.0-gguf) · [Hugging Face (`MiniCPM-OCR-Jev-gguf`)](https://huggingface.co/openbmb/MiniCPM-OCR-Jev-gguf) (Apache-2.0)
- **Inference runtimes:** [`node-llama-cpp`](https://github.com/withcatai/node-llama-cpp) and [`llama.cpp`](https://github.com/ggml-org/llama.cpp) (`b12909`, MIT)

See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [`models/README.md`](models/README.md) for full dependency notices and checksums.
