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

WORKDIR /opt/Lavalink

# Config + plugins come from mounted volumes (see docker-compose.yml).
