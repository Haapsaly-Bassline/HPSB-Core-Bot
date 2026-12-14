# HPSB Lavalink on Docker: official v4 image + ffmpeg + current yt-dlp.
# YouTube search/direct links are resolved by LavaSrc's ytdlp source; auth is
# PO-token based via the bgutil sidecar (`pot`). No cookies are mounted.
FROM ghcr.io/lavalink-devs/lavalink:4

USER root

# ffmpeg (transcoding) + tools for the Deno/uv installers.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    curl \
    ca-certificates \
    unzip \
    zip \
  && rm -rf /var/lib/apt/lists/*

# Deno (official installer) for yt-dlp JS challenges; without a JS runtime
# current YouTube n-sig challenges fail on some videos.
RUN curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/usr/local sh

# yt-dlp 2026.12+ requires Python >= 3.11, while the lavalink:4 base ships
# Python 3.10 (the last compatible release is 2026.10.21). uv downloads a
# standalone CPython and keeps yt-dlp isolated from the OS packages.
ENV UV_PYTHON_INSTALL_DIR=/opt/uv-python
RUN curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh && \
    uv venv /opt/ytdlp --python 3.12 && \
    uv pip install --python /opt/ytdlp/bin/python \
      yt-dlp yt-dlp-ejs bgutil-ytdlp-pot-provider && \
    rm -rf /root/.cache/uv

# LavaSrc merges yt-dlp stderr into stdout and parses it as STRICT JSON, so a
# single warning breaks the load ("Unrecognized token 'Deprecated'"). Keep
# stdout pure JSON; debug the same binary with stderr via yt-dlp-real.
ENV PYTHONWARNINGS=ignore
RUN cp /opt/ytdlp/bin/yt-dlp /usr/local/bin/yt-dlp-real && \
    printf '#!/bin/sh\nexport PYTHONWARNINGS=ignore\nexec /usr/local/bin/yt-dlp-real "$@" 2>/dev/null\n' > /usr/local/bin/yt-dlp && \
    chmod +x /usr/local/bin/yt-dlp

# LavaSrc-facing wrapper. Besides keeping stdout clean, it pre-warms freshly
# minted googlevideo URLs: the CDN can return 403 for the first ~2 seconds,
# while LavaSrc reads the URL immediately and fails with "Not success status
# code: 403". See the script header for details.
COPY yt-dlp-lavasrc /usr/local/bin/yt-dlp-lavasrc
RUN sed -i 's/\r$//' /usr/local/bin/yt-dlp-lavasrc && \
    chmod +x /usr/local/bin/yt-dlp-lavasrc

RUN yt-dlp --version && ffmpeg -version | head -n1 && deno --version && \
    /opt/ytdlp/bin/python -c 'import ast; ast.parse(open("/usr/local/bin/yt-dlp-lavasrc", encoding="utf-8").read())'

# Bandcamp 403 fix. Lavalink 4.3.0 bundles lavaplayer 2.2.7, which predates
# upstream commit 32e8fed ("Unescape HTML entities in Bandcamp stream URLs").
# Bandcamp embeds `&amp;` inside the signed media URL, and the unpatched client
# sends that literal entity to the CDN, which intermittently answers 403.
# Replace the bundled core jar with the official maven.lavalink.dev snapshot
# of that commit (same 521 classes, one-line change). Pinned by SHA-256.
# Drop this block once the base Lavalink image bundles a lavaplayer release
# that contains the fix. See README.md (Bandcamp 403) and
# lavaplayer-bandcamp.patch for the source diff.
ARG LAVAPLAYER_FIX_URL=https://maven.lavalink.dev/snapshots/dev/arbjerg/lavaplayer/32e8fed67be69c3f5c8b9a9baf2f43f24fd0f949-SNAPSHOT/lavaplayer-32e8fed67be69c3f5c8b9a9baf2f43f24fd0f949-20260705.215807-1.jar
ARG LAVAPLAYER_FIX_SHA256=e46ac9a5e2b0c1a0d2af7a336aefb73884019fa5c072ae35ff02e8f74bcba343
RUN set -eux; \
    curl -fsSL "$LAVAPLAYER_FIX_URL" -o /tmp/lavaplayer-fix.jar; \
    echo "$LAVAPLAYER_FIX_SHA256  /tmp/lavaplayer-fix.jar" | sha256sum -c -; \
    cd /tmp; \
    rm -rf lpwork; \
    mkdir lpwork; \
    cd lpwork; \
    unzip -q /opt/Lavalink/Lavalink.jar 'BOOT-INF/lib/lavaplayer-2.2.7.jar'; \
    cp /tmp/lavaplayer-fix.jar BOOT-INF/lib/lavaplayer-2.2.7.jar; \
    zip -0 -q /opt/Lavalink/Lavalink.jar BOOT-INF/lib/lavaplayer-2.2.7.jar; \
    test "$(unzip -p /opt/Lavalink/Lavalink.jar BOOT-INF/lib/lavaplayer-2.2.7.jar | sha256sum | cut -d' ' -f1)" = "$LAVAPLAYER_FIX_SHA256"; \
    rm -rf /tmp/lpwork /tmp/lavaplayer-fix.jar

WORKDIR /opt/Lavalink

# Config + plugins come from mounted volumes (see docker-compose.yml).
