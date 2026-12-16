# AGENTS.md — HPSB Core Bot

Instructions for any agent working in this repo. Read this before editing.
Last updated: 2026-12-16 (NP/UX rework + `/playfile` landed; added the
"keep this file current" rule).

## Keeping this file current (required)

At the end of every large piece of work — new command, UX rework, refactor,
store schema change, dependency bump — update this file **in the same
commit**, before handing off:

1. Bump "Last updated" (date + one short phrase on what landed).
2. Rewrite the affected section (architecture, music specifics, conventions,
   known gaps) so it describes the code as it is now, not the plan.
3. Delete claims that no longer hold (removed env switches, old glyphs,
   finished gaps) instead of appending a contradicting paragraph.
4. Anything still unverified or waiting on `npm run register` + restart goes
   to Known gaps or the handoff note, never presented as done.

Stale instructions are worse than none: the next agent trusts this file first.

## What this is

A customized Discord bot for the Haapsaly Bassline server. CommonJS Node
(recommended 20+, `engines: >=18`), discord.js v14, audio exclusively via
Lavalink (`lavalink-client`). No TypeScript, no linter configured.

## Run / test / deploy

```powershell
npm test                      # node --test test/*.test.js (~17s, 152 tests)
npm start                     # node src/index.js
npm run register              # deploy slash commands (GUILD-scoped; wipes globals first)
node --check <file>           # syntax check a single file
```

- Lavalink is a **separate process**: Docker in production
  (`lavalink/docker/README.md` is the supported setup), bare-metal Windows
  fallback: `java "-Djava.net.preferIPv4Stack=true" -jar Lavalink.jar` inside
  `lavalink\` (quotes required in PowerShell). Port 2333, password mirrored in
  bot `.env` as `LAVALINK_PASSWORD`.
- Deploying a code change = `npm run register` (new/changed commands) +
  restart the bot process. Lavalink restart is independent.
- CI (`.github/workflows/ci.yml`): tests on Node 20/22, validates
  `lavalink/application.example.yml`, scans tracked files for secret
  fragments. Note: `src/config.js` is tracked and env-driven — never put
  secrets in it. `.env`, `lavalink/application.yml`, cookies are gitignored.

## Architecture

```
src/index.js          entry: client, intents, autoloads commands/ + events/
src/config.js         env parsing (str/int/bool/envMap helpers) + validate() (warn-only)
src/deploy-commands.js  guild deploy (see above)
src/commands/*.js     slash commands, autoloaded by filename (data.name)
src/events/*.js       gateway handlers; ready.js boots everything via manager.startAll()
src/modules/manager.js  module registry/lifecycle (lazy requires inside start fns)
src/modules/music/    service.js (facade) -> engine-lavalink.js, np.js, queue-view.js,
                      resolvers.js, tracks.js, stage.js, bandcamp-fan.js, soundcloud-profile.js
src/modules/publisher/ sources/* -> normalize -> dedup -> queue -> router -> formatter -> Discord;
                      webhooks.js (YT PubSub/Twitch/HPSB/IG HTTP hooks), scheduler.js (polling fallback)
src/modules/honeypot/ detector.js = automod + trap (the manager's 'automod' entry is a noop stub)
src/modules/modcall/  handler.js: panel button -> modal -> staff ticket + DM relay
src/modules/private/  rooms.js (914 lines, VoiceMaster-like private voice) — NO direct tests, handle with care
src/modules/stats/    counter.js: 9 server-stat counters, rename-on-change, >=10 min interval
src/utils/            store.js (single-file JSON store!), embeds.js (shared embeds/badges),
                      music.js (fmtMs/progressBar/parseSeekInput), selfcheck.js, backup.js, logger.js
data/store.json       ALL bot state (dedup, warns, tickets, module overrides...). Backed up
                      periodically to data/backups/ (keep 10). Publisher keeps additional
                      state files of its own (state.js/source-state.js).
```

Manager registry: music, publisher, automod(noop), honeypot, modcall, stats,
private, backup. `stop()` exists only for music/publisher/stats/backup —
honeypot/modcall/private cannot be stopped at runtime, only disabled at boot.

## Music specifics (current state — do not regress silently)

- **Lavalink-only.** `client.music` is initialized in `ready.js`/manager;
  before that commands must reply "Music engine not initialized" (they do).
- **Now Playing card is Components V2 only.** The legacy embed path and the
  `NP_COMPONENTS_V2` env switch were removed. `/nowplaying` sends the same
  V2 container in snapshot (note) mode.
- NP layout (3 rows, monochrome Unicode glyphs, no color emoji):
  1. transport: `⤮` shuffle, `◀◀` prev, `❚❚`/`▸` pause-toggle (blurple), `▶▶` next,
     loop — one glyph per mode: `⇄` off (grey), `↻¹` track (green), `↻` queue (blurple)
  2. seek: `-30s -10s ⏹ +10s +30s` (stop dead center, Danger style);
     live streams instead get a stop-only row
  3. utility: `☰` queue, `⏱` exact-seek modal (non-live only), 🔊︎ volume
     (one static speaker glyph, U+1F50A+VS15 — do NOT reintroduce a
     level-based glyph ladder; the exact level is shown in the meta line
     `Vol: N` next to `In queue: **N**` and inside the prefilled modal field)
- NP tick: `NP_UPDATE_SECS` env, default 10, **minimum 1** (`Math.max(1, ...)`
  in np.js). Live NAV.
- Progress bar (`utils/music.js:progressBar`): `▰` filled / `▱` empty,
  exactly `len` cells, no knob. Live = all `▱` (NP shows its own `● LIVE` line).
- Source badge in NP is **plain text** (`plainBadge()` in np.js strips the
  emoji prefix from `sourceBadge()`, e.g. `🔴 YouTube` -> `YouTube`).
  Emoji badges remain in the regular music embeds — intentional.
- The cover thumbnail has **no description/tooltip** (removed on purpose).
- `/queue` numbering: `01 ▸`, `02 ▸`, ... (`queue-view.js`, zero-padded).
- `/playfile <file>`: plays an audio attachment by URL. Display title/author
  are overridden before queueing via `service.play(..., { display })` ->
  `engine-lavalink.applyTrackDisplay()` (Lavalink HTTP source otherwise
  reports "Unknown title/artist"). Known limit: Discord CDN URLs expire, so
  a file queued for hours may fail to load when its turn comes.
- **Shuffle is irreversible**: `p.queue.shuffle()` mutates upcoming in place;
  no order snapshot, no unshuffle. (Candidate improvement, not implemented.)
- Play glyph warning: `▶` (U+25B6) gets colorized by Discord/Twemoji — use `▸`.
- Voice preflight pattern in music commands: resolve channel ->
  `checkVoice()` from `utils/selfcheck.js` -> `music.play(...)` ->
  stage warning via `modules/music/stage.js` when channel type is 13.

## Conventions

- CommonJS everywhere. Use `logger` (`utils/logger.js`), not `console.*`
  (3 legacy console uses in deploy-commands/config validate only).
- Shared reply embeds come from `utils/embeds.js` (`ack`, `addedTrackEmbed`,
  badges). Music commands historically use HEAD-style texts with `❌`
  prefixes — a deliberate revert; don't mass-rewrite texts without being asked.
- Tests: `node:test` + `node:assert/strict`, files in `test/*.test.js`.
  To test command `execute()` paths, stub `modules/music/service` methods and
  `selfcheck.checkVoice` before requiring the command (see
  `test/playfile.test.js` for the pattern) — never hit a live gateway in tests.
- Store access goes through `utils/store.js` (`load`/`save`/`update`);
  it is a single JSON file — back it up before schema changes.
- Emoji in UX: NP is monochrome-only (see glyph list above). Other panels
  (health, counters, perms, roles, modules, ...) still use color emoji —
  untouched so far; normalize only when explicitly tasked.

## Process lessons (learned the hard way)

- A previous agent died mid-edit on `/playfile` with the work half-applied
  and no tests/handoff. **Finish each item fully**: code + tests green +
  state the risk/live-check still owed. Keep an up-to-date handoff note
  (`HANDOFF-playfile.md` is the current one) when stopping mid-task.
- "Code-complete" != "user-visible": nothing is live until committed,
  `npm run register`ed and the bot restarted (Lavalink separately).
  Always say which of these remain.
- Live verification (real Discord + Lavalink) is the owner's step; unit
  tests stub the engine. Say so explicitly instead of implying live-tested.

## Known gaps (candidates, not yet done)

- No graceful SIGINT/SIGTERM shutdown; `uncaughtException` is logged and the
  process keeps running in an unknown state.
- `private/rooms.js` (914 lines) and `modcall` have no direct unit tests;
  `publisher/webhooks.js` (484 lines) mixes HTTP server + 4 sources + live
  messages — split candidates.
- Command/event autoload has no per-file try/catch: one broken file kills
  startup (and deploy). Wrap loads with log+skip.
- Deps are dated (discord.js ^14.16, axios ^1.7.7, express ^4.21); no
  dependabot. CI secret-scan patterns contain real secret fragments —
  replace with gitleaks-style scanning.
- `validate()` in config only warns on missing env.
