# Lavalink — setup notes

Production runs Lavalink in Docker on the server; see **`docker/README.md`**
for the supported deployment. This page covers the bare-metal Windows
fallback and the plugin/POT details shared by both.

Why Lavalink: Jockie runs on Java + Lavalink (their public repos are Java
infra, including a conscrypt TLS fork — they fight detection at the TLS
layer). Repeating their TLS patches in Node is unrealistic, but offloading
audio to Lavalink is not: all fetching/transcoding lives in the Java process,
the bot only controls it.

## Requirements (Windows host PC)

- Java 17+: https://adoptium.net/ → Temurin 17 JRE `.msi` installer
  (check: `java -version` in a fresh PowerShell window)
- Node.js 20+ for the bot itself
- Python 3.11+ for current yt-dlp (the Docker image uses its own Python 3.12)
- Deno (yt-dlp JS runtime for current YouTube challenges)

## Setup (Windows, bare metal)

1. Download `Lavalink.jar` into this folder:
   https://github.com/lavalink-devs/Lavalink/releases (take v4, the `Lavalink.jar` file)
2. Copy the template and fill secrets (this file is gitignored and never committed):
   ```powershell
   Copy-Item application.example.yml application.yml
   ```
   - set `lavalink.server.password` and mirror it into the bot `.env` (`LAVALINK_PASSWORD`);
   - paste tokens as needed (see matrix below): YouTube OAuth `refreshToken`,
     LavaSrc `arl` / `masterDecryptionKey` / store tokens, Spotify keys;
   - check plugin versions against their GitHub releases;
   - set `lavasrc.sources.ytdlp.path` to the LavaSrc yt-dlp wrapper and point
     the two `--extractor-args youtubepot-bgutilhttp:base_url=...` values at
     your POT provider (see below).
3. First manual run for verification (PowerShell inside `lavalink\`):
   ```powershell
   java "-Djava.net.preferIPv4Stack=true" -jar Lavalink.jar
   ```
   Wait for `Lavalink is ready to accept connections` on port 2333 (no plugin errors).
   Quotes around `-D...` are required, otherwise PowerShell splits the flag.
4. Autostart: Task Scheduler → `java.exe` with arguments
   `"-Djava.net.preferIPv4Stack=true" -jar "C:\path\to\lavalink\Lavalink.jar"`,
   working directory = `lavalink\`, trigger on system start. Or a `.bat` in autostart:
   ```bat
   @echo off
   cd /d C:\HPSB\lavalink
   java "-Djava.net.preferIPv4Stack=true" -jar Lavalink.jar
   ```
5. Bot `.env`: `MUSIC_ENGINE=lavalink`, `LAVALINK_HOST=127.0.0.1`,
   `LAVALINK_PORT=2333`, `LAVALINK_PASSWORD=...` (same as step 2).
   Moving Lavalink to a Docker server instead? See `docker/README.md`
   (same node/plugins, POT sidecar instead of cookies; only `LAVALINK_HOST`
   changes in bot `.env`).

`preferIPv4Stack`: some ISPs have hanging IPv6 (timeout instead of refusal) and,
unlike Node, Java has no Happy Eyeballs — without the flag, occasional requests
(e.g. to the Spotify API) die with `Read timed out`.

## Plugins (`plugins/`, jars are gitignored)

- `youtube-plugin-1.18.2.jar` — YouTube search/metadata only; direct links are
  deliberately left to LavaSrc's ytdlp source (`allowDirectVideoIds: false`).
- `lavasrc-plugin-4.8.3.jar` — Spotify/Apple/Deezer/Tidal/Qobuz plus the
  `ytdlp` source that resolves YouTube URLs and `ytsearch:` playback.
- `soundy-plugin-1.1.0.jar` — **must be copied by hand** (not on a Maven repo).
  SoundCloud removed progressive MP3/Opus transcodings on 2025-12-31 and only
  serves AAC in fragmented-MP4 HLS, which upstream lavaplayer's SoundCloud
  reader cannot parse: every search/link died with
  `RuntimeException: Did not detect any supported formats`
  (`DefaultSoundCloudFormatHandler.chooseBestFormat`). `soundy` (MIT) speaks
  that format and keeps `scsearch:`, URLs, sets and metadata.

  ```powershell
  git clone https://github.com/lowkwrs/soundy
  cd soundy
  # needs a JDK 17 (Lavalink's JRE is not enough): Temurin 17 JDK
  .\gradlew.bat :plugin:jar
  Copy-Item plugin\build\libs\soundy-plugin-1.1.0.jar <...>\lavalink\plugins\
  ```

  In `application.yml` keep `sources.soundcloud: false` (otherwise the built-in
  reader claims `scsearch:`/URLs first) and add `plugins.soundy.enabled: true`.
  Verified 2026-11-01 on Lavalink 4.2.2 / lavaplayer 2.2.6: `scsearch:` and
  `soundcloud.com` links resolve, AAC HLS decodes, seeks work.

### yt-dlp + POT (YouTube, cookie-free)

YouTube playback through LavaSrc shells out to `yt-dlp` at load and playback
time. Current YouTube requires a PO token, so:

1. Install current `yt-dlp` (2026.12+ needs Python ≥ 3.11) and
   `yt-dlp-ejs` into its Python environment; install a JS runtime (Deno).
2. Run the bgutil POT provider. In Docker it is the `pot` service
   (`http://pot:4416`); on bare metal run the same image on port 4416:
   ```powershell
   docker run -d --name hpsb-pot -p 127.0.0.1:4416:4416 `
     --restart unless-stopped brainicism/bgutil-ytdlp-pot-provider:latest
   ```
   and use `base_url=http://127.0.0.1:4416` in both yt-dlp arg lists.
3. Install the `bgutil-ytdlp-pot-provider` pip plugin into the same Python
   environment as yt-dlp, otherwise the `youtubepot-bgutilhttp` extractor
   arguments are ignored.

`yt-dlp` prints warnings on stderr, and LavaSrc merges stderr into stdout
before parsing JSON. It also returns `403` for about two seconds on a freshly
minted googlevideo URL, while LavaSrc starts reading immediately. The Docker
image therefore points LavaSrc at `yt-dlp-lavasrc` (source:
`docker/yt-dlp-lavasrc`), which:

- captures stderr and writes only JSON to stdout;
- pre-warms the media URL with a one-byte range request until the CDN returns
  `200`/`206`, then hands yt-dlp's JSON to LavaSrc;
- logs attempts to `/tmp/yt-dlp-lavasrc.log` inside the container.

Manual commands can still use `/usr/local/bin/yt-dlp`; use
`/usr/local/bin/yt-dlp-real` when stderr is needed for debugging. For a
bare-metal install, run the same Python wrapper (Python 3.11+) with
`YTDLP_REAL` pointing at `yt-dlp.exe`, and set `path` to a launcher for it.
The Docker node is the supported production setup.

## What you get

- All providers from one place (YouTube/Spotify/Apple/Deezer/SoundCloud/Bandcamp/HTTP)
- Spotify via ISRC — exact matches instead of lookalikes
- Playlists, `ytsearch:`/`scsearch:` search, queue and filters — like Jockie
- The bot survives Lavalink restarts (reconnects), audio doesn't depend on the bot's network

## Source matrix

The bot runs EXCLUSIVELY on Lavalink (legacy engine removed from code).

| Source | Status | Needed |
|---|---|---|
| Bandcamp / HTTP radio | ✅ work | nothing |
| SoundCloud | ✅ work (via `soundy` jar) | `plugins/soundy-plugin-1.1.0.jar` + `soundcloud: false` (see Plugins above) |
| Vimeo | ❌ off | source is dead |
| Spotify (links + `spsearch:`) | ❌ off | needs Premium on the Spotify app owner; keys stay in the block for later |
| Deezer | ⏳ waits for tokens | `arl` (deezer.com cookie) + `masterDecryptionKey`; unlocks direct audio + Spotify mirror without YouTube |
| Apple Music / Tidal / Qobuz | ⏳ wait for tokens | blocks are pre-wired in yml, flip `sources.*: true` after pasting the token |
| YouTube | ✅ search + links | search/metadata — youtube-plugin; direct links and playback — LavaSrc `ytdlp` + bgutil POT sidecar (no cookies). Requires the `pot` service and the extractor args in `application.yml`. |
| Yandex / VK | ❌ removed | owner decision |
| Audiomack | ❌ unavailable | not covered by this stack (LavaSrc ytdlp source is YouTube-only); only direct mp3 links work |

Token guides: https://github.com/topi314/LavaSrc#configuration
(Spotify / Apple Music / Deezer / Tidal / Qobuz sections).

## Bandcamp 403 fix (lavaplayer)

Lavalink 4.3.0 bundles lavaplayer 2.2.7, which sends literal `&amp;` from
Bandcamp's signed media URLs and intermittently receives `403`. Upstream
commit `32e8fed` ("Unescape HTML entities in Bandcamp stream URLs") fixes it.
The production Docker image downloads the official `maven.lavalink.dev`
snapshot of that commit, pins it by SHA-256, and replaces the nested
`BOOT-INF/lib/lavaplayer-2.2.7.jar` inside `Lavalink.jar` at build time; see
`docker/README.md` and `docker/lavaplayer-bandcamp.patch`. A bare-metal
install needs the same jar replacement (or a Lavalink release that bundles a
fixed lavaplayer). The bot additionally drops malformed Bandcamp album
separators (`...bandcamp.comnull`) before queueing.

## YouTube cookies (fallback only)

The normal setup needs **no cookies**. Keep this only for the day POT stops
being enough and the server IP is flagged:

1. Log into a **burner** Google account (NOT the main one) in Chrome/Edge.
2. Install the **Get cookies.txt LOCALLY** extension, open `youtube.com`, Export.
3. Save as `cookies.txt` next to `application.yml` (gitignored, never commit — it is a live session).
4. Mount it into the container and add `--cookies /opt/Lavalink/cookies.txt`
   to both `customLoadArgs` and `customPlaybackArgs`.
5. Cookies expire every few weeks — re-export when YouTube links start failing.
