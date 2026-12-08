# Lichen Journal `v0.1.0-beta.3`

**Private daily writing with on-device MiniCPM agents. Everything stays on your computer—no accounts, no cloud, no subscriptions.**

This beta build ships for open-source evaluation and the **MiniCPM Spark Program S2 (On-Device Agent Challenge)**.

▶ **[Watch the 2-minute demo on YouTube](https://www.youtube.com/watch?v=97S5Rl7sMcU)** — air-gap privacy check, Self-Healing Photo Intake (`MiniCPM-OCR 1.0` + `Jev` + `V 4.7`), and Grounded Past Echoes (`MiniCPM-V 4.7 1B` + SQLite FTS5) running live on an RTX 3060.

---

## Unreleased since `v0.1.0-beta.3`

- **Paginated sidebar timeline (`src/renderer/src/components/Sidebar.jsx`, `src/renderer/src/App.jsx`):** Shows ten entries per page (`Prev` / `Next` with an announced range and automatic loading beyond the first 200 entries), resets to page one when searching or filtering by tag, and jumps to the page holding the selected calendar date.
- **Quick page-flip lock (`src/renderer/src/components/Editor.jsx`):** Adds a one-click lock toggle beside the save indicator to keep the page open across cursor leave, app switching, and hiding the window without changing Settings.
- **Photo-completion banner (`src/renderer/src/components/PhotoImportModal.jsx`):** Shows an inline status banner (`Image processed — N words ready to review below.`) and scrolls the review area into view once a photo finishes reading.

---

## What's new since `v0.1.0-beta.2`

- **Photo intake GPU startup & compute-mode sync (`src/main/photo-intake.js`):** Start the `127.0.0.1` Jev `llama-server` lazily on the first score request (after the whole-page `llama-mtmd-cli` read finishes) to eliminate concurrent Vulkan initialization stalls, and rebuild the cached server instance if the user switches CPU/GPU mode in Settings.
- **Safer band alignment & low-confidence guards (`src/main/ocr-segment.js`, `src/main/ocr-agent.js`, `src/main/ocr.js`):**
  - Fall back cleanly to a whole-page region when horizontal ink projection collapses a dense/skewed photo into one giant band alongside small edge slivers.
  - Preserve `source: 'ocr'` on unimproved `needs-review` passages, guard low-confidence multi-word passages against silent truncation or misaligned duplication, and raise `MiniCPM-V 4.7` Vision `readWith()` default `maxTokens` from `512` to `2048`.
- **Threads sentence numbering & formatting (`src/main/ai-prompts.js`, `src/main/ai-agent.js`):** Preserve unpunctuated lines (poems and OCR line breaks) in `numberSentences()`, format `<checks>` as readable numbered lines, and fetch numbered sentences for up to two matched past pages within the 3-tool ceiling.
- **Documentation & screenshots (`README.md`, `docs/AGENT_PATTERN.md`):** Updated UI Settings labels, added live handwritten photo-intake and trace screenshots, documented observed RTX 3060 GPU / CPU timings, and stated honest photo-intake limits for skewed or two-page handwritten spreads.

---

## Core capabilities

- **Air-gapped SQLite vault:** One page per local calendar day in `vault/lichen_journal.sqlite` (WAL + FTS5 full-text search, tags, calendar, privacy page-turn cover, Markdown + `metadata.json` ZIP export, and two-step typed `DELETE` purge). Packaged builds block outbound HTTP(S), WebSocket, and DNS requests at the Electron session layer outside the explicit, pinned model downloader.
- **Self-Healing Photo Intake (`MiniCPM-OCR 1.0` + `MiniCPM-OCR Jev` + `MiniCPM-V 4.7`):** Imports PNG, JPEG, or WebP photos locally without saving images to disk or the vault; scores passages via loopback `llama-server`, repairs contrast and retries, escalates stubborn regions or isolated sketches to V 4.7 vision, and shows clickable crop strips + **Show check details** trace.
- **Grounded Past Echoes (`MiniCPM-V 4.7 1B` + SQLite FTS5):** **Finish page** extracts mood, themes, key lines, and palettes without touching the journal body; **Find past echoes** queries read-only SQLite/FTS5 tools and verifies every past-date quote against the stored sentence.

---

## Hardware & first-run Smart features

- **No weights bundled:** The AppImage bundles the CPU and Vulkan `llama.cpp` (`b12909`) runtimes, not GGUF model files. You can journal immediately offline without downloading any models.
- **First-run Smart features setup:** Open **Set up smart features** (or **Settings → Smart features**) to download the pinned OpenBMB MiniCPM GGUF files from Hugging Face with automatic size and SHA-256 verification—or import already-downloaded files from a local folder.
- **Processor-first, video card optional:**
  - **Linux / Windows (x64):** Defaults to CPU for reliability and supports opting into GPU acceleration in **Settings → Appearance** after a live child-process probe loads the model and generates tokens. Any GPU failure falls back cleanly to CPU.
  - **macOS (Apple Silicon):** Uses **Metal** automatically with an option to switch to CPU.
  - **Requirements:** 6 GB RAM minimum (8 GB recommended).

---

## Linux x64 artifact & SHA-256 checksum

Make the AppImage executable (`chmod +x Lichen-Journal-0.1.0-Linux-x86_64.AppImage`) and run it directly:

| File | Size | SHA-256 |
| --- | --- | --- |
| `Lichen-Journal-0.1.0-Linux-x86_64.AppImage` | 239,616,549 bytes (228.5 MiB) | `310f586176f37930ea34d1eb3d1e23f4525562b5e9c742e856b560bf4ddb7a0e` |

The SHA-256 above is for the exact uploaded file in this release; if the copy you downloaded hashes differently, download it again.

Verify locally with:

```bash
sha256sum Lichen-Journal-0.1.0-Linux-x86_64.AppImage
```

> **Note:** This beta ships an unsigned Linux x64 AppImage. Windows and macOS artifacts can be built from source on their target OS (`npm run dist:win` / `npm run dist:mac`; see `docs/release.md`). The SQLite vault is intentionally unencrypted—rely on full-disk encryption for encryption at rest.
