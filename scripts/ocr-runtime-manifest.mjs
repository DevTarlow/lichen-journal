// Pinned llama.cpp build used for local multimodal reads. It carries both the
// `llama-mtmd-cli` page reader and the `llama-server` decision server that
// scores OCR text with MiniCPM-OCR Jev; keep each binary and its shared
// libraries together. b12909 is the first pinned build that serves the
// MiniCPM-OCR Jev decision model; page reading output is unchanged.
export const OCR_RUNTIME_RELEASE = 'b12909';

export const OCR_RUNTIME_MANIFEST = Object.freeze({
  'linux-x64': {
    archive: 'llama-b12909-bin-ubuntu-x64.tar.gz',
    bytes: 23668950,
    sha256: 'ccccd27421ff50287d7cccc4a6e333f519693cbe5077f2c6af333fc562b7457d',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12909/llama-b12909-bin-ubuntu-x64.tar.gz',
    gpu: {
      archive: 'llama-b12909-bin-ubuntu-vulkan-x64.tar.gz',
      bytes: 35927116,
      sha256: '2de298831260fe95db04232a70094b12fd0cda334f90a7929804aaf04a0b55dc',
      url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12909/llama-b12909-bin-ubuntu-vulkan-x64.tar.gz'
    }
  },
  'linux-arm64': {
    archive: 'llama-b12909-bin-ubuntu-arm64.tar.gz',
    bytes: 19205345,
    sha256: 'd09eb09dc77a9538ba1fb8b7dd6823242467dde17e03f857389b31a2d37dc730',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12909/llama-b12909-bin-ubuntu-arm64.tar.gz'
  },
  'darwin-x64': {
    archive: 'llama-b12909-bin-macos-x64.tar.gz',
    bytes: 12757749,
    sha256: '48f0c866c64bad01cde02b52e869ea88affe447ee10d532859c78969dbaf22ec',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12909/llama-b12909-bin-macos-x64.tar.gz'
  },
  'darwin-arm64': {
    archive: 'llama-b12909-bin-macos-arm64.tar.gz',
    bytes: 17027341,
    sha256: '13b33f7ce475c97b9030c3873a8d1d0bbbfee70544ea2d177395fb962edddd73',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12909/llama-b12909-bin-macos-arm64.tar.gz'
  },
  'win32-x64': {
    archive: 'llama-b12909-bin-win-cpu-x64.zip',
    bytes: 25484891,
    sha256: '8b4156e15bedbca7cc9b3c60ec27e11624bc74f9fcc6970eb47071905f9b1116',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12909/llama-b12909-bin-win-cpu-x64.zip',
    gpu: {
      archive: 'llama-b12909-bin-win-vulkan-x64.zip',
      bytes: 37989702,
      sha256: '9908f93c14798a6e03213b4cb5358ff952720019ab5fc39e990258075618eb4a',
      url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12909/llama-b12909-bin-win-vulkan-x64.zip'
    }
  },
  'win32-arm64': {
    archive: 'llama-b12909-bin-win-cpu-arm64.zip',
    bytes: 13511016,
    sha256: '82b1933f6d47523fb4b6314909903c5ef8573b986ef26e1ae2f5ba9f9872d548',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12909/llama-b12909-bin-win-cpu-arm64.zip'
  }
});

export function currentRuntimeKey(platform = process.platform, arch = process.arch) {
  return `${platform}-${arch}`;
}
