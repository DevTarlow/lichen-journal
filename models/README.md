# Model files

Lichen Journal does **not** ship any GGUF model files. On first run, the app
offers to download the three required weights once, verifies their SHA-256, and
stores them under the app's user-data directory. Three optional extras add the
closed-loop verification and vision steps and are downloaded one at a time from
Settings:

```
<userData>/models/MiniCPM-V-4_7-1B-Q4_K_M.gguf
<userData>/models/MiniCPM-OCR-1_0-Q4_K_M.gguf
<userData>/models/mmproj-model-f16-4x.gguf
<userData>/models/mmproj-v47-f16-4x.gguf          (optional)
<userData>/models/MiniCPM-OCR-Jev-Q4_K_M.gguf     (optional)
<userData>/models/mmproj-model-f16.gguf           (optional)
```

The OCR `llama-mtmd-cli` runtimes are bundled separately under
`vendor/llama/<platform>-<arch>/`: a processor build at the root, plus a Vulkan
build under `gpu/` on Windows/Linux x64. They are not model files. The companion
uses the matching `node-llama-cpp` processor/Vulkan/Metal prebuilt backend.

## Companion

**File:** `MiniCPM-V-4_7-1B-Q4_K_M.gguf`
**Size:** 672,003,680 bytes (0.63 GiB)
**SHA-256:** `f18f594747e5317ab490cff9c06339c9cfb89acbe2f02ebc48a4e167bc23576d`
**Source:** https://huggingface.co/openbmb/MiniCPM-V-4.7-1B-gguf
**License:** Apache-2.0 (OpenBMB MiniCPM-V 4.7 1B)

This is the repository-root Q4_K_M file, whose embedded chat template keeps
thinking disabled. The `thinking/` variants are not used.

## OCR page reader

**File:** `MiniCPM-OCR-1_0-Q4_K_M.gguf`
**Size:** 529,106,816 bytes (0.49 GiB)
**SHA-256:** `c80a703400633f298cc2fddf6d493a541be36918c0801c0b1bf3f14c5703ce49`
**Source:** https://huggingface.co/openbmb/MiniCPM-OCR-1.0-gguf
**License:** Apache-2.0 (OpenBMB MiniCPM-OCR 1.0)

**File:** `mmproj-model-f16-4x.gguf` (vision projector, required)
**Size:** 901,017,536 bytes (0.84 GiB)
**SHA-256:** `ceed82261b3b1380c3165f8b37c10117a50093be1362cbfeeb692fa036444682`
**Source:** https://huggingface.co/openbmb/MiniCPM-OCR-1.0-gguf
**License:** Apache-2.0 (OpenBMB MiniCPM-OCR 1.0)

The OCR model is run by the bundled llama.cpp `llama-mtmd-cli` runtime. See
[`../vendor/llama/README.md`](../vendor/llama/README.md).

## Page vision reader (optional)

**File:** `mmproj-v47-f16-4x.gguf` (MiniCPM-V 4.7 vision projector)
**Size:** 901,033,888 bytes (0.84 GiB)
**SHA-256:** `1e0ab439877e6896ded59ff24cdd242fdffb236394f6fc4a5b019cbd60bb5f4a`
**Source:** https://huggingface.co/openbmb/MiniCPM-V-4.7-1B-gguf
**License:** Apache-2.0 (OpenBMB MiniCPM-V 4.7 1B)

This is the companion model's own vision projector. The app stores it under a
distinct local name because the published file name is the same as the OCR
projector's. With it installed, the photo reader can re-read a doubtful line with
MiniCPM-V 4.7 and describe a sketch as a separate visual note. It runs through the
same bundled `llama-mtmd-cli` runtime as photo reading.

## Second-check reader (optional)

**File:** `MiniCPM-OCR-Jev-Q4_K_M.gguf`
**Size:** 1,274,405,248 bytes (1.19 GiB)
**SHA-256:** `f4921483b445b32c25c4c77ddca9f86e707b0f505ecc3dfef31e041dff6f4edb`
**Source:** https://huggingface.co/openbmb/MiniCPM-OCR-Jev-gguf
**License:** Apache-2.0 (OpenBMB MiniCPM-OCR Jev)

**File:** `mmproj-model-f16.gguf` (vision projector, required by the reader above)
**Size:** 671,372,416 bytes (0.63 GiB)
**SHA-256:** `cad9364b900f79a90c12e371aa07a7cb901966c9f673262379c31b051eeb313a`
**Source:** https://huggingface.co/openbmb/MiniCPM-OCR-Jev-gguf
**License:** Apache-2.0 (OpenBMB MiniCPM-OCR Jev)

Jev is a decision model, not a text generator: given the page image and a
candidate reading, it returns a probability that the reading matches. The app
serves it with the bundled `llama-server` binary on `127.0.0.1` only, for the
length of a photo import. Without it, photo intake still completes with a single
local read plus a visual and deterministic check.

## Development setup

The `models/` directory is intentionally ignored by git. For development,
tests, and smoke runs, download the required files there:

```bash
npm run model:fetch
npm run model:fetch -- --all   # also the optional verification and vision files
npm run model:verify
```

`model:fetch` downloads from the pinned URLs, verifies each SHA-256, and refuses
to install a truncated or altered file. The packaged app does not include these
files; it downloads them into user data on first run or through Settings.

The OCR runtime is fetched separately for development/packaging:

```bash
npm run ocr:runtime:fetch
npm run ocr:runtime:verify
```

## Attribution

MiniCPM-V 4.7 1B, MiniCPM-OCR 1.0, and MiniCPM-OCR Jev were created by OpenBMB.
See the model cards for evaluation details, limitations, and the Apache-2.0
license text:

- https://huggingface.co/openbmb/MiniCPM-V-4.7-1B
- https://huggingface.co/openbmb/MiniCPM-OCR-1.0
- https://huggingface.co/openbmb/MiniCPM-OCR-Jev

The GGUF quantizations are published by OpenBMB:

- https://huggingface.co/openbmb/MiniCPM-V-4.7-1B-gguf
- https://huggingface.co/openbmb/MiniCPM-OCR-1.0-gguf
- https://huggingface.co/openbmb/MiniCPM-OCR-Jev-gguf

The bundled OCR and decision executables are from llama.cpp release b12909, MIT
licensed:
https://github.com/ggml-org/llama.cpp
