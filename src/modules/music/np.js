// Live Now Playing (like Notes): one message per guild, ticking
// progress bar and buttons. Engine doesn't matter -- all via MusicService.
// Updates every NP_UPDATE_SECS (min 1).
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder,
  MessageFlags, ModalBuilder, SectionBuilder, SeparatorBuilder,
  TextDisplayBuilder, ThumbnailBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { fmtMs, progressBar, parseSeekInput } = require('../../utils/music');
const { logger } = require('../../utils/logger');
const { config } = require('../../config');
const music = require('./service');
const { buildQueueEmbed } = require('./queue-view');

const parsedUpdateSecs = Number(process.env.NP_UPDATE_SECS || 10);
const UPDATE_SECS = Number.isFinite(parsedUpdateSecs) ? Math.max(1, parsedUpdateSecs) : 10;
// Components V2 only: one container with the cover, progress and buttons.
const sessions = new Map(); // guildId -> { channelId, messageId, timer, lastSnap? }
const trackGen = new Map(); // guildId -> generation counter (trackStart race guard)

const { sourceBadge, MUSIC_FOOTER } = require('../../utils/embeds');

// V1 used monochrome Unicode glyphs in text labels. Keep that look in V2:
// real color emoji (🔀⏮️…) made the row noisy and the buttons look huge.
function glyphButton(customId, glyph, style = ButtonStyle.Secondary) {
  return new ButtonBuilder().setCustomId(customId).setLabel(glyph).setStyle(style);
}

function loopButton(mode) {
  // One glyph per mode (plus color): ⇄ grey = off, ↻¹ green = repeat track,
  // ↻ blurple = repeat queue.
  if (mode === 1) return glyphButton('np:loop', '↻¹', ButtonStyle.Success);
  if (mode === 2) return glyphButton('np:loop', '↻', ButtonStyle.Primary);
  return glyphButton('np:loop', '⇄', ButtonStyle.Secondary);
}

function buildRow(snap) {
  return new ActionRowBuilder().addComponents(
    glyphButton('np:shuffle', '⤮'),
    glyphButton('np:prev', '◀◀'),
    new ButtonBuilder().setCustomId('np:pause').setLabel(snap.paused ? '▸' : '❚❚').setStyle(ButtonStyle.Primary),
    glyphButton('np:next', '▶▶'),
    loopButton(snap.repeatMode),
  );
}

function isLive(snap) {
  return !!snap?.track?.isLive || !(snap?.durationMs > 0);
}

// Second row: quick seek offsets around the stop button (⏹) in the
// center. Hidden for live streams -- Lavalink cannot seek them; live gets
// a stop-only row instead.
function buildSeekRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('np:seek:-30').setLabel('-30s').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('np:seek:-10').setLabel('-10s').setStyle(ButtonStyle.Secondary),
    glyphButton('np:stop', '⏹', ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('np:seek:+10').setLabel('+10s').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('np:seek:+30').setLabel('+30s').setStyle(ButtonStyle.Secondary),
  );
}

function buildStopRow() {
  return new ActionRowBuilder().addComponents(
    glyphButton('np:stop', '⏹', ButtonStyle.Danger),
  );
}

// Third row: peek at the queue / exact-seek modal / volume, all without
// leaving the Now Playing message. Exact seek is hidden for live streams.
// Volume is one static speaker glyph (text presentation, monochrome);
// the exact level lives in the modal field, prefilled on open.
function buildUtilityRow(snap) {
  const buttons = [glyphButton('np:queue', '☰')];
  if (!isLive(snap)) buttons.push(glyphButton('np:seekmodal', '⏱'));
  buttons.push(
    new ButtonBuilder()
      .setCustomId('np:volume')
      .setLabel('\u{1F50A}\uFE0E')
      .setStyle(ButtonStyle.Secondary),
  );
  return new ActionRowBuilder().addComponents(...buttons);
}

function buildComponents(snap) {
  const rows = [buildRow(snap), isLive(snap) ? buildStopRow() : buildSeekRow()];
  rows.push(buildUtilityRow(snap));
  return rows;
}

// Components V2 shell around the V1 layout: a small right-side cover
// (Section thumbnail), the old title/description/progress sizes, then the
// controls. No full-width banner and no large empty spacers.
// The NP card shows the plain source name: the colored circle prefix from
// sourceBadge() ('🔴 YouTube') looks out of place here. The emoji badges
// stay in the regular music embeds.
function plainBadge(source) {
  return sourceBadge(source).replace(/^\S+\s+/, '');
}

function buildContainer(snap, { note = null } = {}) {
  const t = snap.track || {};
  const badge = plainBadge(t.source);
  const linked = /^https?:\/\//i.test(t.url || '') ? `[${t.title || 'Unknown'}](${t.url})` : `**${t.title || 'Unknown'}**`;
  const heading = `${snap.radioLabel ? 'Live / Radio' : `Now Playing${badge ? ` • ${badge}` : ''}`}${snap.paused ? ' • Paused' : ''}`;
  const bodyLines = [`### ${heading}`];
  if (snap.radioLabel) bodyLines.push(`**${String(snap.radioLabel).slice(0, 200)}**`);
  bodyLines.push(linked);
  if (!snap.radioLabel && t.author) bodyLines.push(String(t.author).slice(0, 300));
  const body = bodyLines.join('\n').slice(0, 3500);

  // No accent color: a colored strip makes the V2 card look boxed-in.
  const container = new ContainerBuilder();
  // V1 had the cover as a small right-side thumbnail, not a huge banner.
  const cover = String(t.thumbnail || '').trim();
  if (/^https?:\/\//i.test(cover)) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(body))
        .setThumbnailAccessory(
          new ThumbnailBuilder().setURL(cover),
        ),
    );
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
  }

  const left = snap.durationMs > 0 ? fmtMs(snap.positionMs) : 'LIVE';
  const right = snap.durationMs > 0 ? fmtMs(snap.durationMs) : t.durationLabel || 'LIVE';
  const lines = [
    snap.durationMs > 0
      ? `\`${left}\` ${progressBar(snap.positionMs, snap.durationMs, 18)} \`${right}\``
      : '● LIVE',
  ];
  const meta = [];
  if ((snap.size ?? 0) > 0) meta.push(`In queue: **${snap.size}**`);
  if (snap.volume != null) meta.push(`Vol: ${snap.volume}`);
  if (badge && snap.radioLabel) meta.push(`Source: ${badge}`);
  if (meta.length) lines.push(meta.join(' • '));
  // V1 put the footer inside the embed, above the buttons; keep that order.
  lines.push(note
    ? `-# ${note} • ${config.botName}`
    : (t.requesterTag ? `-# Requested by ${t.requesterTag}` : `-# ${MUSIC_FOOTER}`));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n').slice(0, 3900)));

  if (!note) {
    // One thin gap, not the large empty separator that ballooned the card.
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(1));
    const rows = buildComponents(snap);
    rows.forEach((row, i) => {
      if (i > 0) container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(1));
      container.addActionRowComponents(row);
    });
  }
  return container;
}

function seekModal() {
  return new ModalBuilder()
    .setCustomId('np:seekmodal')
    .setTitle('Seek to a position')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('time')
          .setLabel('Time (1:30) or offset (+30 / -15)')
          .setPlaceholder('1:30')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(16),
      ),
    );
}

function volumeModal(volume) {
  const n = Number(volume);
  const current = Number.isFinite(n) ? Math.max(0, Math.min(200, Math.round(n))) : 100;
  return new ModalBuilder()
    .setCustomId('np:volmodal')
    .setTitle('Volume')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('volume')
          .setLabel('Volume (0–200)')
          .setValue(String(current))
          .setPlaceholder('100')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMinLength(1)
          .setMaxLength(3),
      ),
    );
}

function stopTimer(guildId) {
  const s = sessions.get(guildId);
  if (s?.timer) clearInterval(s.timer);
}

async function render(client, guildId) {
  const s = sessions.get(guildId);
  if (!s) return false;
  let snap = null;
  try { snap = music.npSnapshot(client, guildId); } catch { snap = null; }
  // Session identity: a stale in-flight tick must not finalize a NEWER track's
  // session (trackStart replaced it while we were awaiting).
  if (sessions.get(guildId) !== s) return false;
  if (!snap) { await finalize(client, guildId, 'Queue finished'); return false; }
  try {
    const ch = await client.channels.fetch(s.channelId).catch(() => null);
    if (!ch?.isTextBased()) { stopTimer(guildId); sessions.delete(guildId); return false; }
    const msg = await ch.messages.fetch(s.messageId).catch(() => null);
    if (!msg) { stopTimer(guildId); sessions.delete(guildId); return false; }
    s.lastSnap = snap;
    await msg.edit({ components: [buildContainer(snap)], flags: MessageFlags.IsComponentsV2 });
    return true;
  } catch {
    stopTimer(guildId);
    sessions.delete(guildId);
    return false;
  }
}

async function trackStart(client, guildId, channel) {
  // Generation guard: two fast consecutive trackStarts race (both read the old
  // session, both send a new message). Only the latest may own the session --
  // the loser must not overwrite it (leaked timer + double edits every tick).
  const gen = (trackGen.get(guildId) || 0) + 1;
  trackGen.set(guildId, gen);
  stopTimer(guildId);
// Old NP message goes away (footer + remove buttons), new track -- always NEW
// message: editing buried-in-history NP nobody will see.
  const prev = sessions.get(guildId);
  sessions.delete(guildId);
  if (prev?.messageId) {
    try {
      const ch = await client.channels.fetch(prev.channelId).catch(() => null);
      const msg = ch?.isTextBased?.() ? await ch.messages.fetch(prev.messageId).catch(() => null) : null;
      if (msg && trackGen.get(guildId) === gen) {
        if (prev.lastSnap) {
          await msg.edit({
            components: [buildContainer(prev.lastSnap, { note: 'Played' })],
            flags: MessageFlags.IsComponentsV2,
          }).catch(() => {});
        } else {
          await msg.edit({ components: [] }).catch(() => {});
        }
      }
    } catch {}
  }
  if (!channel?.isTextBased?.()) return;
  if (trackGen.get(guildId) !== gen) return; // superseded while editing prev
  let snap = null;
  try { snap = music.npSnapshot(client, guildId); } catch { snap = null; }
  if (!snap) return;
  try {
    const payload = { components: [buildContainer(snap)], flags: MessageFlags.IsComponentsV2 };
    const msg = await channel.send(payload);
    if (trackGen.get(guildId) !== gen) {
      // Superseded while sending -- remove our orphan, keep the winner's session.
      await msg.delete().catch(() => {});
      return;
    }
    const timer = setInterval(() => render(client, guildId).catch(() => {}), UPDATE_SECS * 1000);
    timer.unref?.();
    sessions.set(guildId, { channelId: channel.id, messageId: msg.id, timer, lastSnap: snap });
  } catch (e) { logger.warn('[np] send failed', e.message); }
}

async function finalize(client, guildId, note) {
  const s = sessions.get(guildId);
  if (!s) return;
  try {
    const ch = await client.channels.fetch(s.channelId).catch(() => null);
    const msg = ch?.isTextBased?.() ? await ch.messages.fetch(s.messageId).catch(() => null) : null;
    // Session identity (checked AFTER awaits): a newer trackStart owns the
    // session now -- touch neither its timer, message nor map entry.
    if (sessions.get(guildId) !== s) return;
    stopTimer(guildId);
    sessions.delete(guildId);
    if (msg) {
      if (s.lastSnap) {
        await msg.edit({
          components: [buildContainer(s.lastSnap, { note: note || 'Stopped' })],
          flags: MessageFlags.IsComponentsV2,
        }).catch(() => {});
      } else {
        await msg.edit({ components: [] }).catch(() => {});
      }
    }
  } catch {}
}

function sameVoice(interaction, client) {
  let botVoice = null;
  try { botVoice = music.voiceChannelId(client, interaction.guildId); } catch { botVoice = null; }
  const myChannel = interaction.member?.voice?.channelId;
  return !!myChannel && (!botVoice || myChannel === botVoice);
}

async function voiceError(interaction) {
  await interaction.reply({ content: 'Join the same voice channel the bot is playing in.', flags: MessageFlags.Ephemeral }).catch(() => {});
}

// Buttons. Only for those in the same voice channel as the bot.
async function handleButton(interaction, client) {
  const guildId = interaction.guildId;
  let snap = null;
  try { snap = music.npSnapshot(client, guildId); } catch { snap = null; }
  if (!snap) {
    await interaction.reply({ content: 'Nothing is playing.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!sameVoice(interaction, client)) { await voiceError(interaction); return true; }
  const id = interaction.customId;
  if (id === 'np:queue') {
    const v = music.queueView(client, guildId);
    const embed = buildQueueEmbed(v, interaction.channel?.url);
    if (!embed) {
      await interaction.reply({ content: 'Queue is empty.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (id === 'np:volume') {
    await interaction.showModal(volumeModal(snap.volume)).catch(() => {});
    return true;
  }
  if (id === 'np:seekmodal') {
    if (isLive(snap)) {
      await interaction.reply({ content: 'Live streams cannot be seeked.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    await interaction.showModal(seekModal()).catch(() => {});
    return true;
  }
  try {
    // Acknowledge FIRST (3s interaction budget), then do the work.
    // A late deferUpdate throws away the token even when the action succeeded.
    await interaction.deferUpdate().catch(() => {});
    if (id.startsWith('np:seek:')) {
      if (!isLive(snap)) {
        const delta = Number(id.slice('np:seek:'.length));
        if (Number.isFinite(delta)) {
          const target = Math.max(0, Math.min(snap.positionMs + delta * 1000, snap.durationMs));
          await music.seek(client, guildId, target);
        }
      }
    } else if (id === 'np:shuffle') await music.shuffle(client, guildId);
    else if (id === 'np:prev') await music.prev(client, guildId);
    else if (id === 'np:pause') await music.pause(client, guildId, !snap.paused);
    else if (id === 'np:next') await music.skip(client, guildId);
    else if (id === 'np:loop') await music.loop(client, guildId, ((snap.repeatMode ?? 0) + 1) % 3);
    else if (id === 'np:stop') {
      // Finalize first: destroying the player emits queueEnd, which would
      // otherwise rewrite the note to "Queue finished" before our edit.
      await finalize(client, guildId, 'Stopped');
      await music.stop(client, guildId);
    }
    await render(client, guildId);
  } catch (e) {
    logger.warn('[np] button failed', e.message);
  }
  return true;
}

// Exact-position modal submitted from the NP ⏱ button.
async function handleSeekModal(interaction, client) {
  const guildId = interaction.guildId;
  let snap = null;
  try { snap = music.npSnapshot(client, guildId); } catch { snap = null; }
  if (!snap) {
    await interaction.reply({ content: 'Nothing is playing.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!sameVoice(interaction, client)) { await voiceError(interaction); return true; }
  if (isLive(snap)) {
    await interaction.reply({ content: 'Live streams cannot be seeked.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  const parsed = parseSeekInput(interaction.fields.getTextInputValue('time'), {
    currentMs: snap.positionMs,
    durationMs: snap.durationMs,
  });
  if (!parsed) {
    await interaction.reply({ content: 'Format: `1:30`, `90`, or an offset like `+30` / `-15`.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!(await music.seek(client, guildId, parsed.ms))) {
    await interaction.reply({ content: 'Seeking is not supported for this source.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  await interaction.reply({ content: `Seeked to \`${fmtMs(parsed.ms)}\`.`, flags: MessageFlags.Ephemeral }).catch(() => {});
  await render(client, guildId);
  return true;
}

// Volume modal submitted from the NP volume-glyph button. The field is
// prefilled with the player's current volume (exact number shown there;
// the button itself carries one static speaker glyph).
async function handleVolumeModal(interaction, client) {
  const guildId = interaction.guildId;
  let snap = null;
  try { snap = music.npSnapshot(client, guildId); } catch { snap = null; }
  if (!snap) {
    await interaction.reply({ content: 'Nothing is playing.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!sameVoice(interaction, client)) { await voiceError(interaction); return true; }
  const raw = String(interaction.fields.getTextInputValue('volume') || '').trim();
  if (!/^\d{1,3}$/.test(raw)) {
    await interaction.reply({ content: 'Volume must be a whole number from 0 to 200.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  const level = Number(raw);
  if (level < 0 || level > 200) {
    await interaction.reply({ content: 'Volume must be a whole number from 0 to 200.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!(await music.volume(client, guildId, level))) {
    await interaction.reply({ content: 'Could not change the volume right now.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  await interaction.reply({ content: `Volume set to **${level}%**.`, flags: MessageFlags.Ephemeral }).catch(() => {});
  await render(client, guildId);
  return true;
}

module.exports = { trackStart, render, finalize, handleButton, handleSeekModal, handleVolumeModal, buildRow, buildComponents, buildContainer, volumeModal };
