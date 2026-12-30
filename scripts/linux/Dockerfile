# All prerequisites stay inside this build image, not in the user's Windows/WSL.
FROM node:24.14.0-bookworm-slim AS node-runtime
FROM ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl git build-essential cmake pkg-config file xz-utils \
    libwebkit2gtk-4.1-dev libgtk-3-dev libxdo-dev libssl-dev librsvg2-dev \
    patchelf libfuse2 xdg-utils ffmpeg pulseaudio-utils libsecret-tools \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node-runtime /usr/local/ /usr/local/
ENV CARGO_HOME=/opt/cargo RUSTUP_HOME=/opt/rustup PATH=/opt/cargo/bin:$PATH
ARG RUST_VERSION=1.94.0
RUN curl --fail --show-error --location https://sh.rustup.rs -o /tmp/bot-rustup.sh \
    && sh /tmp/bot-rustup.sh -y --profile minimal --default-toolchain "$RUST_VERSION"
ARG WHISPER_REF=v1.9.4
RUN git clone --depth 1 --branch "$WHISPER_REF" https://github.com/ggml-org/whisper.cpp.git /opt/whisper.cpp \
    && cmake -S /opt/whisper.cpp -B /opt/whisper.cpp/build \
       -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF \
       -DGGML_CUDA=OFF -DWHISPER_CURL=OFF -DWHISPER_BUILD_TESTS=OFF \
    && cmake --build /opt/whisper.cpp/build --parallel 4 --target whisper-cli whisper-server
ENV BUILD_FFMPEG_PATH=/usr/bin/ffmpeg \
    BUILD_WHISPER_CLI_PATH=/opt/whisper.cpp/build/bin/whisper-cli \
    BUILD_WHISPER_SERVER_PATH=/opt/whisper.cpp/build/bin/whisper-server \
    APPIMAGE_EXTRACT_AND_RUN=1
WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run check && npm test && npm run tauri:build && npm run test:package
# Metadata needed to track third-party builds; sources/licenses must accompany
# distribution when required by their licenses (see LINUX.md).
RUN mkdir -p /workspace/src-tauri/target/release/bundle/build-info \
    && git -C /opt/whisper.cpp rev-parse HEAD > /workspace/src-tauri/target/release/bundle/build-info/whisper-commit.txt \
    && dpkg-query -W > /workspace/src-tauri/target/release/bundle/build-info/linux-packages.txt
CMD ["cp", "-a", "/workspace/src-tauri/target/release/bundle/.", "/out/"]
