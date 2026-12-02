# Local llama.cpp runtime

This directory holds the pinned llama.cpp build used for local page reading and
for the optional second-check reader. It carries two executables:

- `llama-mtmd-cli` reads a page photo or a doubtful region (MiniCPM-OCR 1.0 and
  MiniCPM-V 4.7 vision).
- `llama-server` answers the decision questions of MiniCPM-OCR Jev on
  `127.0.0.1` only, for the length of one photo import.

The binaries are downloaded per platform by:

```bash
npm run ocr:runtime:fetch
npm run ocr:runtime:verify
```

Each platform directory (`linux-x64`, `darwin-arm64`, `win32-x64`, and so on)
is ignored by git. `electron-builder` copies the current platform directory into
the packaged app as `resources/llama/`.

Lichen Journal never downloads this runtime at application runtime. It is a
build/development artifact, like the GGUF models.

The pinned build is llama.cpp `b12909`. The `llama-server` process is started
only when the optional second-check reader is installed, is bound to the
loopback address, and is never reachable from the renderer or the network.
