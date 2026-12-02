# Lichen Journal `v0.1.0-beta.2`

**Private daily writing with on-device MiniCPM agents. Everything stays on your computer—no accounts, no cloud, no subscriptions.**

This beta build ships for open-source evaluation and the **MiniCPM Spark Program S2 (On-Device Agent Challenge)**.

This corrected build repackages the `v0.1.0-beta` release so the published source tag matches the AppImage. The app still reports version `0.1.0`, and the Linux filename is unchanged.

▶ **[Watch the 2-minute demo on YouTube](https://www.youtube.com/watch?v=97S5Rl7sMcU)** — air-gap privacy check, Self-Healing Photo Intake (`MiniCPM-OCR 1.0` + `Jev` + `V 4.7`), and Grounded Past Echoes (`MiniCPM-V 4.7 1B` + SQLite FTS5) running live on an RTX 3060.

---

## What's included

- **Air-gapped SQLite vault**
  - One page per local calendar day stored in a single `vault/lichen_journal.sqlite` file (SQLite WAL + FTS5 full-text search, tags, calendar, and privacy page-turn cover).
  - Packaged builds block every outbound HTTP(S), WebSocket, and DNS request at the Electron session layer outside the explicit, pinned model downloader.
  - Full data ownership: Markdown + `metadata.json` ZIP export and two-step typed (`DELETE`) database wipe.
- **Self-Healing Photo Intake (`MiniCPM-OCR 1.0` + `MiniCPM-OCR Jev` + `MiniCPM-V 4.7`)**
  - Import PNG, JPEG, or WebP photos of handwritten or printed pages locally without saving the photo to disk or the vault.
  - Closed-loop verification: **MiniCPM-OCR 1.0** reads the page, **MiniCPM-OCR Jev** (served on loopback `127.0.0.1` via bundled `llama-server`) scores each passage crop, low-confidence lines are repaired and re-read or escalated to **MiniCPM-V 4.7** vision, and any line that still needs human eyes is shown as a clickable crop review card.
  - Collapsible **Show check details** drawer exposes per-section scores, repair steps, and compute backend.
- **Grounded Past Echoes (`MiniCPM-V 4.7 1B` + SQLite FTS5)**
  - **Finish page** produces a single-screen summary (Mood, Themes, Key lines, Page colors) without ever writing into your journal body.
  - **Find past echoes** runs read-only local SQLite/FTS5 queries and passes candidate links through a deterministic grounding gate that verifies every date and replaces every quote with the exact sentence stored in SQLite, with full tool-call visibility under **Show check details**.
- **Reusable local agent patterns (`docs/AGENT_PATTERN.md`)**
  - Documents the closed-loop verification, loopback decision-server lifecycle, and deterministic grounding architecture used in Lichen Journal for other Electron/Node local-AI builders.

---

## Hardware & first-run Smart features

- **No weights bundled:** The AppImage bundles the CPU and Vulkan `llama.cpp` runtimes, not GGUF model files. You can journal immediately offline without downloading any models.
- **First-run Smart features setup:** Open **Set up smart features** (or **Settings → Smart features**) to download the pinned OpenBMB MiniCPM GGUF files from Hugging Face with automatic size and SHA-256 verification—or import already-downloaded files from a local folder.
- **Processor-first, video card optional:**
  - **Linux / Windows (x64):** Defaults to CPU for reliability and supports opting into the bundled **Vulkan** GPU backend in **Settings → Performance** after a live child-process probe loads the model and generates tokens. Any GPU failure falls back cleanly to CPU.
  - **macOS (Apple Silicon):** Uses **Metal** automatically with an option to switch to CPU.
  - **Requirements:** 6 GB RAM minimum (8 GB recommended).

---

## Linux x64 artifact & SHA-256 checksum

Make the AppImage executable (`chmod +x Lichen-Journal-0.1.0-Linux-x86_64.AppImage`) and run it directly:

| File | Size | SHA-256 |
| --- | --- | --- |
| `Lichen-Journal-0.1.0-Linux-x86_64.AppImage` | 239,610,251 bytes (228.5 MiB) | `6ee80d5f05d95b8c1be8fa46f80d05a7c47e6e723291bb09ac67eec68d4566c1` |

The SHA-256 above is for the exact uploaded file in this release; if the copy you downloaded hashes differently, download it again.

Verify locally with:

```bash
sha256sum Lichen-Journal-0.1.0-Linux-x86_64.AppImage
```

> **Note:** This beta ships an unsigned Linux x64 AppImage. Windows and macOS artifacts can be built from source on their target OS (`npm run dist:win` / `npm run dist:mac`; see `docs/release.md`). The SQLite vault is intentionally unencrypted—rely on full-disk encryption for encryption at rest.
