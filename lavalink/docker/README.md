# Lavalink in Docker (server) — production node

Goal: one reproducible node for both bots; only the machine changes. Music
auth is cookie-free: YouTube PO tokens come from the `pot` sidecar,
SoundCloud from the local `soundy` jar. The bot can stay on the host PC —
only Lavalink moves. Voice keeps working because Lavalink joins Discord
voice itself; the bot just sends control commands (the extra bot↔node hop
is fine, audio goes node→Discord directly).

## 1. Prepare files (on the Windows host)

In `lavalink/docker/` you need these files (all gitignored, never commit):

```powershell
cd lavalink/docker
Copy-Item ..\application.example.yml .\application.yml   # or an existing working application.yml
# plugin jars only (NOT the loose .class files in plugins\):
Copy-Item ..\plugins\youtube-plugin-1.18.2.jar .\plugins\
Copy-Item ..\plugins\lavasrc-plugin-4.8.3.jar .\plugins\
Copy-Item ..\plugins\soundy-plugin-1.1.0.jar .\plugins\   # SoundCloud AAC HLS
```

There is **no `cookies.txt`** in this setup. YouTube auth is PO-token based.

Then edit the **copy** `lavalink/docker/application.yml` — Windows paths must
become container paths, and the POT URL must use the compose service name
(everything else stays byte-identical, passwords/tokens/OAuth untouched):

```yaml
plugins:
  lavasrc:
    sources:
      ytdlp:
        path: "/usr/local/bin/yt-dlp-lavasrc"
        customLoadArgs: ["-q", "--no-warnings", "--flat-playlist", "--skip-download", "-J", "--extractor-args", "youtubepot-bgutilhttp:base_url=http://pot:4416"]
        customPlaybackArgs: ["-q", "--no-warnings", "-f", "bestaudio", "-J", "--extractor-args", "youtubepot-bgutilhttp:base_url=http://pot:4416"]
```

Use `yt-dlp-lavasrc`, **not** plain `yt-dlp`: Google's media CDN rejects
freshly minted googlevideo URLs with `403` for about two seconds, and LavaSrc
starts reading immediately. The wrapper pre-warms the URL with a one-byte
range request before returning yt-dlp's JSON, so playback starts instead of
dying with `Not success status code: 403`. It also keeps stdout pure JSON.
Manual commands can still use `/usr/local/bin/yt-dlp`; wrapper diagnostics
are in `/tmp/yt-dlp-lavasrc.log` inside the container.

Keep `lavalink.server.sources.soundcloud: false` and
`plugins.soundy.enabled: true`. `soundy-plugin-1.1.0.jar` is not on a Maven
repo, so the jar in `plugins/` is required — Lavalink cannot download it.
The pinned YouTube/LavaSrc jars are listed in `application.yml` and can be
re-downloaded, but shipping them avoids a startup download.

## 2. Ship to the server

```powershell
scp -r lavalink/docker user@SERVER:/opt/hpsb-lavalink
```

(`application.yml` contains live secrets — scp only, no git, no chat, no
screenshots.)

> **Alternative: move an already-built image.** If you built here and don't
> want to rebuild there (or the target has slow internet):
> ```powershell
> docker build -t hpsb-lavalink:4 lavalink/docker
> docker save hpsb-lavalink:4 | gzip > hpsb-lavalink.tar.gz
> scp hpsb-lavalink.tar.gz user@SERVER:/opt/
> ```
> On Ubuntu: `docker load -i /opt/hpsb-lavalink.tar.gz`, then still copy
> `docker-compose.yml` + `application.yml` + `plugins/` and
> `docker compose up -d` (no `--build`). Note: cross-architecture (e.g.
> amd64 → ARM) does NOT work this way — rebuild on the target instead.
> Rebuilding on the target is preferred anyway: it bakes in the freshest
> yt-dlp.

## 3. Start on the server

```bash
cd /opt/hpsb-lavalink
docker compose pull pot
docker compose up -d --build
docker compose logs -f   # wait for "Lavalink is ready to accept connections"
```

No plugin errors + `ready to accept connections` on `:2333` = success.
The `pot` service is internal-only (no published ports); Lavalink reaches it
at `http://pot:4416` on the compose network.

## 4. Point the bot at it

In the bot `.env` (bot itself does NOT move, no code changes needed):

```env
LAVALINK_HOST=<docker-server-IP-or-hostname>   # was 127.0.0.1
LAVALINK_PORT=2333                             # same
LAVALINK_PASSWORD=<same as lavalink.server.password>
LAVALINK_SECURE=false                          # true only behind TLS
```

Restart the bot. `/health` → `✅ lavalink: <host>:2333 reachable`.
Music commands are unchanged; if the node is down they answer cleanly
instead of cryptic errors.

## 5. Day-2 operations

- **YouTube auth = PO tokens** (`pot` sidecar, no cookies). If links start
  failing, first check the sidecar:
  ```bash
  docker compose ps
  docker logs --tail 50 hpsb-pot
  ```
  then rebuild/pull both parts:
  ```bash
  docker compose pull pot
  docker compose build --no-cache lavalink
  docker compose up -d
  ```
  Last resort if the IP gets flagged: re-add a burner `cookies.txt` mount +
  `--cookies` args (history in git), then `docker compose restart`.
- **yt-dlp rots fast**: `docker compose build --no-cache && docker compose up -d`
  pulls the latest yt-dlp at build time. Rebuild when links fail.
  The base `lavalink:4` image ships Python 3.10, but current yt-dlp and
  `yt-dlp-ejs` require Python ≥ 3.11 — the Dockerfile therefore installs a
  standalone Python 3.12 via `uv`. Don't replace that with `pip3 install`
  into the system Python. Verified 2026-12-12: Python 3.12.16,
  yt-dlp 2026.12.06, yt-dlp-ejs 0.9.0, bgutil plugin 2.0.2.
- **Keep yt-dlp stdout clean**: LavaSrc starts yt-dlp with
  `redirectErrorStream(true)` and parses stdout as strict JSON, so one Python
  warning corrupts every load (`Unrecognized token 'Deprecated'`). The image
  ships three entry points:
  - `/usr/local/bin/yt-dlp` — drops stderr; safe for manual JSON commands.
  - `/usr/local/bin/yt-dlp-real` — the real binary with stderr visible; use it
    for debugging (`docker exec hpsb-lavalink /usr/local/bin/yt-dlp-real -v ...`).
  - `/usr/local/bin/yt-dlp-lavasrc` — the wrapper LavaSrc must call. It drops
    stderr, pre-warms fresh media URLs, and logs to `/tmp/yt-dlp-lavasrc.log`.
- **Playback says `403` immediately after load**: usually a cold googlevideo
  URL. `yt-dlp-lavasrc` retries the one-byte warm-up for up to 10 seconds;
  check `/tmp/yt-dlp-lavasrc.log`. `prewarm ok` means the URL was warm when
  handed to LavaSrc, so a later 403 points at the POT sidecar or a changed
  YouTube behaviour, not at the wrapper. `prewarm failed` means the CDN kept
  rejecting the URL — inspect `docker logs hpsb-pot` and rebuild both images.
- **Bandcamp `403` after load**: Lavalink 4.3.0 bundles lavaplayer 2.2.7,
  which predates upstream fix `32e8fed` ("Unescape HTML entities in Bandcamp
  stream URLs"). Bandcamp signs media URLs containing `&amp;`; the old client
  sent the literal entity, and the CDN intermittently answered `403`. The
  Dockerfile downloads the official `maven.lavalink.dev` snapshot of that
  commit, verifies its SHA-256, and swaps it into `Lavalink.jar` as
  `BOOT-INF/lib/lavaplayer-2.2.7.jar` (same 521 entries; only
  `BandcampAudioTrack.class` and `version.txt` differ). At boot, and in
  `/v4/info`, Lavaplayer reports `32e8fed...-SNAPSHOT`. Verify the packaged
  jar:
  ```bash
  docker exec hpsb-lavalink sh -c \
    "unzip -p /opt/Lavalink/Lavalink.jar BOOT-INF/lib/lavaplayer-2.2.7.jar | sha256sum"
  # e46ac9a5e2b0c1a0d2af7a336aefb73884019fa5c072ae35ff02e8f74bcba343
  ```
  Source diff: `lavaplayer-bandcamp.patch`. Remove the Dockerfile block and
  this note once the base image bundles a lavaplayer release with the fix.
- **Plugins**: pinned in `application.yml` (`youtube-plugin:1.18.2`,
  `lavasrc:4.8.3`); bump versions there, `docker compose up -d` re-downloads
  (or drop new jars into `plugins/`).
- **SoundCloud (`soundy`)**: unlike the pinned pair, `soundy-plugin-1.1.0.jar`
  is not on a Maven repo — build it (JDK 17 + `gradlew :plugin:jar`, see
  `../README.md`) and drop it into `plugins/`, then
  `docker compose restart lavalink`. `application.yml` must keep
  `sources.soundcloud: false` and `plugins.soundy.enabled: true`. Without the
  jar, SoundCloud fails with `Did not detect any supported formats`.
- **Firewall**: `:2333` has only the password for auth — bind/publish it to
  trusted nets only (see the commented examples in `docker-compose.yml`),
  ideally bot-IP-only.
- **OAuth refreshToken**: lives in `application.yml` and refreshes itself; it
  only covers the youtube-plugin search/metadata path now. Keep the file safe
  (it is a Google session of the burner account).

## Why Docker and not a second bare install

- One `Dockerfile` = ffmpeg + Deno + Python 3.12 + yt-dlp, versioned and
  rebuildable; no "works on my machine" drift between host PC and server.
- Volumes keep the mutable bits (config/plugins) outside the image, so
  rebuilds never eat secrets.
- No Java install on the server; the image brings its own JRE.
- The `pot` sidecar is updated independently of the Lavalink image.
