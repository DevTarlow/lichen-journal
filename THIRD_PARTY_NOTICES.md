# Third-party notices

Lichen Journal's own application code is licensed under the GNU General Public
License, version 3 (GPL-3.0-only); see [`LICENSE`](LICENSE). The application
bundles or depends on the following open-source projects and model artifacts.
Their licenses remain in effect.

| Component | Version | License | Source |
| --- | --- | --- | --- |
| Electron | 45.x | MIT | https://github.com/electron/electron |
| Chromium | bundled with Electron | BSD-3-Clause and other licenses | https://www.chromium.org/ |
| Node.js | bundled with Electron | MIT | https://nodejs.org/ |
| React / React DOM | 19.x | MIT | https://github.com/facebook/react |
| Vite | 7.x | MIT | https://github.com/vitejs/vite |
| better-sqlite3 | 13.x | MIT | https://github.com/WiseLibs/better-sqlite3 |
| SQLite | 3.x | Public domain | https://sqlite.org/ |
| node-llama-cpp | 3.22.x | MIT | https://github.com/withcatai/node-llama-cpp |
| llama.cpp | node-llama-cpp bundled processor/Vulkan/Metal builds + b12909 processor/Vulkan/Metal OCR and decision runtimes | MIT | https://github.com/ggml-org/llama.cpp |
| archiver | 7.x | MIT | https://github.com/archiverjs/node-archiver |
| font8x8 glyph data | embedded 8x8 bitmap font | Public domain | https://github.com/dhepper/font8x8 |
| MiniCPM-V 4.7 1B | Q4_K_M GGUF (downloaded) | Apache-2.0 | https://huggingface.co/openbmb/MiniCPM-V-4.7-1B |
| MiniCPM-V 4.7 GGUF quantization | Q4_K_M (downloaded) | Apache-2.0 | https://huggingface.co/openbmb/MiniCPM-V-4.7-1B-gguf |
| MiniCPM-OCR 1.0 | Q4_K_M GGUF + 4x projector (downloaded) | Apache-2.0 | https://huggingface.co/openbmb/MiniCPM-OCR-1.0 |
| MiniCPM-V 4.7 vision projector | F16 4x projector (downloaded, optional) | Apache-2.0 | https://huggingface.co/openbmb/MiniCPM-V-4.7-1B-gguf |
| MiniCPM-OCR Jev | Q4_K_M decision model + F16 projector (downloaded, optional) | Apache-2.0 | https://huggingface.co/openbmb/MiniCPM-OCR-Jev |

## Model attribution

MiniCPM-V 4.7 1B was developed by OpenBMB. The root Q4_K_M GGUF (thinking
disabled) is downloaded by the user at first run; it is not redistributed in
the application package. It is distributed under the Apache License 2.0. The
complete license text is available at:

https://www.apache.org/licenses/LICENSE-2.0

The second-check reader renders the candidate text with an embedded 8x8 bitmap
font (Daniel Hepper's font8x8, public domain, based on the public-domain IBM VGA
font) so the renderer needs no native image library.

Model card and limitations:

https://huggingface.co/openbmb/MiniCPM-V-4.7-1B

MiniCPM-OCR 1.0 was developed by OpenBMB and is also Apache-2.0. Its model and
projector are downloaded by the user; the bundled OCR runtimes are llama.cpp
b12909 processor builds plus Vulkan builds on Windows/Linux x64, all MIT
licensed, used only for local photo OCR.
See <https://huggingface.co/openbmb/MiniCPM-OCR-1.0> and
<https://github.com/ggml-org/llama.cpp>.

MiniCPM-OCR Jev was developed by OpenBMB and is Apache-2.0 as well. Its decision
model and vision projector are optional downloads; they are served locally by the
same bundled llama.cpp `llama-server` binary, bound to `127.0.0.1`, and are used
only to check a page reading against the page image. See
<https://huggingface.co/openbmb/MiniCPM-OCR-Jev>.

## Full license texts

The complete license text for each npm dependency is included in its package
under `node_modules/<package>/LICENSE*` at build time. Electron's license is
included in the packaged Electron distribution. If you distribute a modified
build, retain these notices and license files.

No warranty is provided for third-party components; refer to each project's
license for the applicable terms.
