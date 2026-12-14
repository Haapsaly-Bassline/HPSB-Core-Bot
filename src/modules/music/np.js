// Live Now Playing (like Notes): one message per guild, ticking
// progress bar and buttons. Engine doesn't matter -- all via MusicService.
// Updates every NP_UPDATE_SECS (min 5).
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder,
  EmbedBuilder, MessageFlags, ModalBuilder, SectionBuilder, SeparatorBuilder,
  TextDisplayBuilder, ThumbnailBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { fmtMs, progressBar, parseSeekInput } = require('../../utils/music');
const { logger } = require('../../utils/logger');
const { config } = require('../../config');
const music = require('./service');

const parsedUpdateSecs = Number(process.env.NP_UPDATE_SECS || 10);
const UPDATE_SECS = Number.isFinite(parsedUpdateSecs) ? Math.max(5, parsedUpdateSecs) : 10;
// Components V2 is the default Now Playing layout: one container with the
// cover, progress and buttons. Set NP_COMPONENTS_V2=off for the legacy embed.
function componentsV2Enabled(value) {
  return !/^(0|off|false|no)$/i.test(String(value || 'on').trim());
}
const USE_COMPONENTS_V2 = componentsV2Enabled(process.env.NP_COMPONENTS_V2);
const sessions = new Map(); // guildId -> { channelId, messageId, timer, lastSnap? }
const trackGen = new Map(); // guildId -> generation counter (trackStart race guard)

const { sourceBadge, COLORS, MUSIC_FOOTER } = require('../../utils/embeds');

function buildEmbed(snap) {
  const t = snap.track;
  const badge = sourceBadge(t.source);
  const linked = /^https?:\/\//i.test(t.url || '') ? `[${t.title}](${t.url})` : `**${t.title}**`;
  const head = snap.radioLabel ? `📻 **${String(snap.radioLabel).slice(0, 200)}**\n` : '';
  const e = new EmbedBuilder()
    .setColor(snap.radioLabel || t.isLive ? COLORS.danger : COLORS.music)
    .setTitle(snap.radioLabel ? '📻 Live / Radio' : `Now Playing${badge ? ` • ${badge}` : ''}`)
    .setDescription(`${head}${linked}\n${snap.radioLabel || t.author || ''}`.slice(0, 3500))
    .setTimestamp();
  if (t.thumbnail) e.setThumbnail(t.thumbnail);
  const left = snap.durationMs > 0 ? fmtMs(snap.positionMs) : 'LIVE';
  const right = snap.durationMs > 0 ? fmtMs(snap.durationMs) : t.durationLabel || 'LIVE';
  e.addFields({ name: '​', value: `\`${left}\` ${progressBar(snap.positionMs, snap.durationMs, 18)} \`${right}\`` });
  if ((snap.size ?? 0) > 0) e.addFields({ name: '📋 In queue', value: String(snap.size), inline: true });
  if (badge && snap.radioLabel) e.addFields({ name: 'Source', value: badge, inline: true });
  e.setFooter({ text: t.requesterTag ? `Requested by ${t.requesterTag}` : `${config.botName} • Music` });
  return e;
}

function loopButton(mode) {
  // Text glyphs go in the LABEL: Discord validates setEmoji() as real emoji
  // (COMPONENT_INVALID_EMOJI otherwise). Row color carries the state.
  if (mode === 1) return new ButtonBuilder().setCustomId('np:loop').setLabel('↻').setStyle(ButtonStyle.Success);
  if (mode === 2) return new ButtonBuilder().setCustomId('np:loop').setLabel('↻').setStyle(ButtonStyle.Primary);
  return new ButtonBuilder().setCustomId('np:loop').setLabel('↻').setStyle(ButtonStyle.Secondary);
}

function buildRow(snap) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('np:shuffle').setLabel('⇄').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('np:prev').setLabel('◀◀').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('np:pause').setLabel(snap.paused ? '▶' : '❚❚').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('np:next').setLabel('▶▶').setStyle(ButtonStyle.Secondary),
    loopButton(snap.repeatMode),
  );
}

function isLive(snap) {
  return !!snap?.track?.isLive || !(snap?.durationMs > 0);
}

// Second row: quick seek offsets + modal for an exact position.
// Hidden for live streams -- Lavalink cannot seek them.
function buildSeekRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('np:seek:-30').setLabel('-30s').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('np:seek:-10').setLabel('-10s').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('np:seek:+10').setLabel('+10s').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('np:seek:+30').setLabel('+30s').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('np:seekmodal').setLabel('⏱').setStyle(ButtonStyle.Secondary),
  );
}

function buildComponents(snap) {
  const rows = [buildRow(snap)];
  if (!isLive(snap)) rows.push(buildSeekRow());
  return rows;
}

// Components V2 layout: one container with the cover as a section thumbnail,
// progress/meta text, and the same button rows nested inside the container.
// Discord forbids mixing this with embeds/content, so callers pass components
// plus MessageFlags.IsComponentsV2 only.
function buildContainer(snap, { note = null } = {}) {
  const t = snap.track || {};
  const badge = sourceBadge(t.source);
  const linked = /^https?:\/\//i.test(t.url || '') ? `[${t.title || 'Unknown'}](${t.url})` : `**${t.title || 'Unknown'}**`;
  const head = snap.radioLabel ? `📻 **${String(snap.radioLabel).slice(0, 200)}**\n` : '';
  const title = snap.radioLabel ? '📻 Live / Radio' : `Now Playing${badge ? ` • ${badge}` : ''}`;
  const body = `## ${title}\n${head}${linked}\n${snap.radioLabel || t.author || ''}`.trim().slice(0, 3500);
  const container = new ContainerBuilder().setAccentColor(
    snap.radioLabel || t.isLive ? COLORS.danger : COLORS.music,
  );
  // A Section must have an accessory; without a cover use a plain TextDisplay.
  const cover = String(t.thumbnail || '').trim();
  if (/^https?:\/\//i.test(cover)) {
    const section = new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(body))
      .setThumbnailAccessory(
        new ThumbnailBuilder().setURL(cover).setDescription(String(t.title || 'Cover').slice(0, 1024)),
      );
    container.addSectionComponents(section);
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
  }
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));

  const left = snap.durationMs > 0 ? fmtMs(snap.positionMs) : 'LIVE';
  const right = snap.durationMs > 0 ? fmtMs(snap.durationMs) : t.durationLabel || 'LIVE';
  const lines = [`\`${left}\` ${progressBar(snap.positionMs, snap.durationMs, 18)} \`${right}\``];
  const meta = [];
  if ((snap.size ?? 0) > 0) meta.push(`📋 In queue: **${snap.size}**`);
  if (badge && snap.radioLabel) meta.push(`Source: ${badge}`);
  if (meta.length) lines.push(meta.join(' • '));
  lines.push(t.requesterTag ? `Requested by ${t.requesterTag}` : MUSIC_FOOTER);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n').slice(0, 3900)));

  if (note) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`${note} • ${config.botName}`.slice(0, 2000)));
  } else {
    const rows = buildComponents(snap);
    if (rows.length) container.addActionRowComponents(...rows);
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
    if (USE_COMPONENTS_V2) {
      await msg.edit({ components: [buildContainer(snap)], flags: MessageFlags.IsComponentsV2 });
    } else {
      await msg.edit({ embeds: [buildEmbed(snap)], components: buildComponents(snap) });
    }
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
        if (USE_COMPONENTS_V2) {
          if (prev.lastSnap) {
            await msg.edit({
              components: [buildContainer(prev.lastSnap, { note: 'Played' })],
              flags: MessageFlags.IsComponentsV2,
            }).catch(() => {});
          } else {
            await msg.edit({ components: [] }).catch(() => {});
          }
        } else {
          const e = EmbedBuilder.from(msg.embeds[0] || new EmbedBuilder().setTitle('Now Playing'));
          e.setFooter({ text: `Played • ${config.botName}` });
          await msg.edit({ embeds: [e], components: [] }).catch(() => {});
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
    const payload = USE_COMPONENTS_V2
      ? { components: [buildContainer(snap)], flags: MessageFlags.IsComponentsV2 }
      : { embeds: [buildEmbed(snap)], components: buildComponents(snap) };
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
      if (USE_COMPONENTS_V2) {
        if (s.lastSnap) {
          await msg.edit({
            components: [buildContainer(s.lastSnap, { note: note || 'Stopped' })],
            flags: MessageFlags.IsComponentsV2,
          }).catch(() => {});
        } else {
          await msg.edit({ components: [] }).catch(() => {});
        }
      } else {
        const e = EmbedBuilder.from(msg.embeds[0] || new EmbedBuilder().setTitle('Now Playing'));
        e.setFooter({ text: `${note || 'Stopped'} • ${config.botName}` });
        await msg.edit({ embeds: [e], components: [] }).catch(() => {});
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
  await interaction.reply({ content: '❌ Join the same voice channel the bot is playing in.', flags: MessageFlags.Ephemeral }).catch(() => {});
}

// Buttons. Only for those in the same voice channel as the bot.
async function handleButton(interaction, client) {
  const guildId = interaction.guildId;
  let snap = null;
  try { snap = music.npSnapshot(client, guildId); } catch { snap = null; }
  if (!snap) {
    await interaction.reply({ content: '❌ Nothing is playing.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!sameVoice(interaction, client)) { await voiceError(interaction); return true; }
  const id = interaction.customId;
  if (id === 'np:seekmodal') {
    if (isLive(snap)) {
      await interaction.reply({ content: '❌ Live streams cannot be seeked.', flags: MessageFlags.Ephemeral }).catch(() => {});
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
    await interaction.reply({ content: '❌ Nothing is playing.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!sameVoice(interaction, client)) { await voiceError(interaction); return true; }
  if (isLive(snap)) {
    await interaction.reply({ content: '❌ Live streams cannot be seeked.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  const parsed = parseSeekInput(interaction.fields.getTextInputValue('time'), {
    currentMs: snap.positionMs,
    durationMs: snap.durationMs,
  });
  if (!parsed) {
    await interaction.reply({ content: '❌ Format: `1:30`, `90`, or an offset like `+30` / `-15`.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!(await music.seek(client, guildId, parsed.ms))) {
    await interaction.reply({ content: '❌ Seeking is not supported for this source.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  await interaction.reply({ content: `⏩ Seeked to \`${fmtMs(parsed.ms)}\`.`, flags: MessageFlags.Ephemeral }).catch(() => {});
  await render(client, guildId);
  return true;
}

module.exports = { trackStart, render, finalize, handleButton, handleSeekModal, buildEmbed, buildRow, buildComponents, buildContainer, componentsV2Enabled };
