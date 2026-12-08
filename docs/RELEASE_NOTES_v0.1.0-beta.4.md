# Lichen Journal `v0.1.0-beta.4`

**Private daily writing with on-device MiniCPM agents. Everything stays on your computer—no accounts, no cloud, no subscriptions.**

This beta build ships for open-source evaluation and the **MiniCPM Spark Program S2 (On-Device Agent Challenge)**.

▶ **[Watch the 2-minute demo on YouTube](https://www.youtube.com/watch?v=97S5Rl7sMcU)** — air-gap privacy check, Self-Healing Photo Intake (`MiniCPM-OCR 1.0` + `Jev` + `V 4.7`), and Grounded Past Echoes (`MiniCPM-V 4.7 1B` + SQLite FTS5) running live on an RTX 3060.

---

## What's new since `v0.1.0-beta.3`

- **Paginated sidebar timeline (`src/renderer/src/components/Sidebar.jsx`, `src/renderer/src/App.jsx`):**
  - Displays ten entries per page with `Prev` / `Next` controls, an announced `role="status"` page range, and automatic loading beyond the first 200 entries.
  - Resets to page one when searching or filtering by tag, jumps to the page containing a selected calendar date, and guards against duplicate-only pages so `Next` disables cleanly when no new entries arrive.
- **Quick page-flip lock (`src/renderer/src/components/Editor.jsx`):** Adds a one-click lock toggle beside the save indicator with a stable accessible name and `aria-pressed` state so you can keep a page open across cursor leave, app switching, and hiding the window without changing Settings.
- **Photo-completion review banner (`src/renderer/src/components/PhotoImportModal.jsx`):** Shows a single inline `role="status"` banner (`Image processed — N words ready to review below.`) and scrolls the review area into view once a photo finishes reading, without firing a duplicate toast.
- **Agent & photo-intake reliability (`src/main/ai-agent.js`, `src/main/photo-intake.js`):**
  - Enforces the 3-tool ceiling in the Threads agent when two planned checks miss and the fallback search runs, falling back cleanly to `pickAnchors`.
  - Serializes Jev `llama-server` rebuilds so a previous server finishes disposing before a replacement is created or started, and includes `threads`, `runtimePath`, and `gpuRuntimePath` in the server configuration key.

---

## Core capabilities

- **Air-gapped SQLite vault:** One page per local calendar day in `vault/lichen_journal.sqlite` (WAL + FTS5 full-text search, tags, calendar, privacy page-turn cover + quick page-flip lock, Markdown + `metadata.json` ZIP export, and two-step typed `DELETE` purge). Packaged builds block outbound HTTP(S), WebSocket, and DNS requests at the Electron session layer outside the explicit, pinned model downloader.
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
| `Lichen-Journal-0.1.0-Linux-x86_64.AppImage` | 239,616,554 bytes (228.5 MiB) | `fc3592e29e28a6b2d2b11c7a2cd3d2c79352b6f4c5e41f04bdb43a7425468f3a` |

The SHA-256 above is for the exact uploaded file in this release; if the copy you downloaded hashes differently, download it again.

Verify locally with:

```bash
sha256sum Lichen-Journal-0.1.0-Linux-x86_64.AppImage
```

> **Note:** This beta ships an unsigned Linux x64 AppImage. Windows and macOS artifacts can be built from source on their target OS (`npm run dist:win` / `npm run dist:mac`; see `docs/release.md`). The SQLite vault is intentionally unencrypted—rely on full-disk encryption for encryption at rest.
