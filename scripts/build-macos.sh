#!/bin/bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo 'Execute este build em um Mac.' >&2; exit 1; }
cd "$(dirname "$0")/.."
for tool in node npm cargo cmake clang git curl otool; do
  command -v "$tool" >/dev/null || { echo "Ferramenta ausente: $tool" >&2; exit 1; }
done
export MACOSX_DEPLOYMENT_TARGET=14.0
work="$(mktemp -d -t aamd)"
echo "Fontes e licenças dos componentes em $work"
git clone --depth 1 --branch v1.9.4 https://github.com/ggml-org/whisper.cpp.git "$work/whisper"
cmake -S "$work/whisper" -B "$work/whisper/build" -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_METAL_EMBED_LIBRARY=ON \
  -DWHISPER_CURL=OFF -DWHISPER_BUILD_TESTS=OFF
cmake --build "$work/whisper/build" --parallel 4 --target whisper-cli whisper-server
git clone --depth 1 --branch n8.0.1 https://github.com/FFmpeg/FFmpeg.git "$work/ffmpeg"
(
  cd "$work/ffmpeg"
  ./configure --disable-autodetect --disable-doc --disable-ffplay --disable-ffprobe \
    --disable-x86asm --disable-shared --enable-static --enable-avfoundation \
    --enable-coremedia --enable-corevideo --enable-audiotoolbox --enable-indev=avfoundation
  make -j4 ffmpeg
  ./ffmpeg -hide_banner -devices 2>&1 | grep avfoundation
)
export BUILD_FFMPEG_PATH="$work/ffmpeg/ffmpeg"
export BUILD_WHISPER_CLI_PATH="$work/whisper/build/bin/whisper-cli"
export BUILD_WHISPER_SERVER_PATH="$work/whisper/build/bin/whisper-server"
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm test
npm run tauri:build
npm run test:package
