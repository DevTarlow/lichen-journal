# Reusable On-Device Agent Patterns in Lichen Journal

Lichen Journal pairs small local MiniCPM models with deterministic main-process checks in Electron/Node.js so every model output is verified before reaching the UI. Both patterns below are standalone, dependency-light CommonJS modules that can be lifted into other local-first desktop apps.

---

## 1. Loopback Jev Self-Healing OCR Loop

**Modules:** [`src/main/ocr-agent.js`](../src/main/ocr-agent.js), [`src/main/ocr-segment.js`](../src/main/ocr-segment.js), [`src/main/ocr-image.js`](../src/main/ocr-image.js), [`src/main/jev-server.js`](../src/main/jev-server.js), [`src/main/jev-client.js`](../src/main/jev-client.js), [`src/main/text-render.js`](../src/main/text-render.js)

### How it works

1. **Normalize & isolate (`0600`):** Convert the user photo to a `0600` JPEG in temp storage (decoding `.webp` via Chromium canvas when needed), write temporary region crops as `0600` PNGs, and track every temp path in a `Set` cleaned inside `finally` before IPC returns.
2. **Whole-page parse:** Run `llama-mtmd-cli` with **MiniCPM-OCR 1.0** (`"Text Recognition:"`) to extract lines while keeping paragraph breaks.
3. **Pure-JS geometry alignment:** Compute an Otsu threshold and horizontal ink-projection bands (`detectLineBands`) directly on raw RGBA pixel buffers (`nativeImage.getBitmap()`), then align OCR lines to bands (`alignTextToBands`), keeping tall non-text bands separate for sketch/doodle inspection and falling back cleanly to a whole-page region when a dense/skewed photo collapses into one giant band plus small edge slivers.
4. **Loopback decision scoring (`MiniCPM-OCR Jev`):**
   - Start `llama-server` (`b12909`) lazily on the first score call (after whole-page OCR exits, avoiding concurrent Vulkan initialization) on an ephemeral `127.0.0.1` port (`--host 127.0.0.1 --port <port> --no-ui`), and stop it deterministically in `finally` at the end of the import (`JevServer` also supports idle shutdown when used standalone).
   - Render each candidate line locally to a PNG data URL using a pure-JS `8×8` bitmap font (`textImageDataUrl`), and `POST /v1/systemone` with `{ state: candidate, images: [cropDataUrl, renderedTextDataUrl], questions: { match: { type: 'noul' } } }`.
5. **Bounded self-heal (`score < 0.85`):**
   - **Repair & retry:** Apply local contrast normalization (`levelsNormalize`) on the default single retry (`DEFAULT_MAX_RETRIES = 1`; `unsharp` / `scale2x` are built in `repairVariants` when callers raise `maxRetries`), re-run OCR 1.0, and re-score with Jev (keeping the higher score when it beats the original by `> 0.02`, while guarding low-confidence multi-word passages against silent truncation or misaligned duplication).
   - **Multimodal escalation:** If still `< 0.85`, escalate the crop to **MiniCPM-V 4.7** (`mmproj`, `maxTokens = 2048`) and let Jev pick the Best-of-N winner—or route inked non-prose bands to V 4.7 for a separate visual caption (`VISION_DESCRIBE_PROMPT`).
6. **Targeted human review + trace:** Regions still `< 0.85` surface their in-memory `cropDataUrl` strip beside the editable text; a collapsible `AgentTrace` disclosure shows per-passage Jev scores, repairs, and backend used.

### Reuse notes
- **Zero extra native deps for image repair:** `ocr-image.js`, `ocr-segment.js`, and `text-render.js` run on plain `{ width, height, data }` RGBA buffers with Node's built-in `zlib`.
- **Graceful degradation:** If Jev or V 4.7 vision weights are not installed, `runPhotoIntake` degrades cleanly to structural scoring (`structuralScore`) or plain single-pass OCR without failing.

---

## 2. Grounded SQLite Tool Agent & Deterministic Gatekeeper

**Modules:** [`src/main/agent-tools.js`](../src/main/agent-tools.js), [`src/main/ai-agent.js`](../src/main/ai-agent.js), [`src/main/ai-utils.js`](../src/main/ai-utils.js), [`src/main/ai-prompts.js`](../src/main/ai-prompts.js), [`src/main/db.js`](../src/main/db.js)

### How it works

1. **Read-only vault tool surface:** Expose 4 strictly read-only SQLite/FTS5 tools (`search_entries_fts`, `get_recent_mood_arc`, `get_entries_by_tag`, `get_entry_sentences`) with hard row caps (`MAX_ROWS = 5`) and JSON budget trimming (`MAX_RESULT_CHARS = 1200`) so tool responses never blow a 4096-token local context.
2. **Tolerant tool planning + fallback:** Prompt the 1B model for at most 2 tool calls (`parseToolPlan`, which recovers flattened or mildly malformed JSON from small models). If the planned FTS query returns `0` matches, run one deterministic content-word fallback search; then deterministically fetch `get_entry_sentences` for up to 2 distinct candidate dates (within a 3-tool ceiling) and present numbered lines cleanly in `<checks>`. If the 1B model returns no verifiable links, `pickAnchors` selects the highest word-overlap stored sentence from the checked pages before passing through the same gate.
3. **Deterministic grounding gate (`verifyThreads`):**
   - Require every proposed link to pass SQLite verification: valid `YYYY-MM-DD` date, not equal to today's date, entry exists in SQLite, and `1 <= sentence_index <= sentences.length`.
   - **Replace** the model's quote/paraphrase with the **verbatim stored sentence** from SQLite.
   - Strip quotation marks around any unverified phrase in the reflection question (`scrubUnverifiedQuotes`), and drop any question if zero links survive verification.
4. **Sampling for small GGUFs:** Run `node-llama-cpp` with `minP: 0` and mild `repeatPenalty` (`penalty: 1.08`, `frequencyPenalty: 0.1`, `presencePenalty: 0.1`, `lastTokens: 64`) per OpenBMB's `llama.cpp` guidance to prevent repetition loops in short structured outputs.
5. **Auditable persistence:** Store verified links + `trace_json` in SQLite (`threads` table, cascaded on delete/purge) and export them cleanly in `metadata.json` and Markdown (`## Threads`).
