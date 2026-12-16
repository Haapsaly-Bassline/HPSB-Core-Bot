const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { config } = require('../config');

// HPSB design tokens: new embeds from here, old ones migrate gradually
const COLORS = {
  primary: 0x7c3aed,
  info: 0x0ea5e9,
  success: 0x22c55e,
  warning: 0xf59e0b,
  danger: 0xef4444,
  music: 0x1db954,
  accent: 0x5865f2, // blurple -- music "added / queue action" family
};

const BOT_NAME = config.botName || 'HPSB Music';
// Avoid "HPSB Music • Music" when the bot name already ends with "Music".
const MUSIC_FOOTER = /(^|\s)music$/i.test(BOT_NAME) ? BOT_NAME : `${BOT_NAME} • Music`;

// Compact confirmation embed for control commands (skip/pause/stop/...).
// Errors stay plain ephemeral text; successes share one look.
function ack(title, desc, { color = COLORS.accent, footer = MUSIC_FOOTER } = {}) {
  const e = new EmbedBuilder().setColor(color).setTimestamp();
  if (title) e.setTitle(String(title).slice(0, 256));
  if (desc) e.setDescription(String(desc).slice(0, 2000));
  if (footer) e.setFooter({ text: footer });
  return e;
}

function baseEmbed({ title, description, url, image, color = 0x7c3aed, footer = 'Haapsaly Bassline' }) {
  const e = new EmbedBuilder().setColor(color).setTimestamp();
  if (title) e.setTitle(String(title).slice(0, 256));
  if (description) e.setDescription(String(description).slice(0, 4000));
  if (url && /^https?:\/\/\S+$/i.test(String(url))) e.setURL(String(url));
  if (image && /^https?:\/\/\S+$/i.test(String(image))) e.setImage(String(image));
  if (footer) e.setFooter({ text: footer });
  return e;
}

function newsEmbed({ title, description, url, image, source = 'HPSB' }) {
  return baseEmbed({ title: `📰 ${title}`, description, url, image, footer: `HPSB • ${source}` });
}

// --- RF-style: link button rows (up to 5 per row, rows in chunks) ---
// links: [{ label, url, emoji }]. Invalid entries (no label/url, non-http URL)
// are SKIPPED, never throw -- callers pass user/webhook-controlled data.
function linkButtonRows(links = []) {
  const rows = [];
  const clean = (Array.isArray(links) ? links : []).filter((l) =>
    l && typeof l.label === 'string' && l.label.trim() && /^https?:\/\/\S+$/i.test(String(l.url || '')));
  for (let i = 0; i < clean.slice(0, 25).length; i += 5) {
    const row = new ActionRowBuilder();
    for (const l of clean.slice(i, i + 5)) {
      const b = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(l.label.slice(0, 80)).setURL(String(l.url));
      if (l.emoji) b.setEmoji(l.emoji);
      row.addComponents(b);
    }
    rows.push(row);
  }
  return rows;
}

// --- Honeypot warning RF-style: red banner + DO NOT POST ---
function honeypotEmbed({ punishment = 'mute 12h', banner } = {}) {
  const e = new EmbedBuilder()
    .setColor(0xff2020)
    .setTitle('⛔ DO NOT POST IN HERE')
    .setDescription(
      'This channel serves as a honeypot for compromised accounts. ' +
      `A bot is monitoring any activity and will punish the user immediately (**${punishment}**). ` +
      'We will not be looking at appeals for people who want to take risks, accidental or as a joke.'
    )
    .setFooter({ text: 'HPSB-HONEYPOT • Haapsaly Bassline' })
    .setTimestamp();
  if (banner) e.setImage(banner);
  return e;
}

function trackLink(track) {
  const title = String(track.title || 'Unknown').slice(0, 300);
  return /^https?:\/\//i.test(track.url || '') ? `**[${title}](${track.url})**` : `**${title}**`;
}

// --- Jockie-style: Added Track ---
// track: { title, url, author, thumbnail, duration, source }
// source: short source code (spotify/soundcloud/deezer/.../http) -- shown as badge.
function addedTrackEmbed(track, position, requester, eta, nextTitle, source) {
  const { fmtMs } = require('./music');
  const badge = sourceBadge(source || track.source);
  const e = new EmbedBuilder()
    .setColor(COLORS.accent)
    .setTitle(`➕ Added Track${badge ? ` • ${badge}` : ''}`)
    .setDescription(`Track\n${trackLink(track)}\n${track.author || ''}`.slice(0, 4000))
    .setTimestamp();
  if (track.thumbnail) e.setThumbnail(track.thumbnail);
  e.addFields(
    { name: 'Estimated time until played', value: eta != null && eta > 0 ? fmtMs(eta) : '0:00', inline: true },
    { name: 'Track Length', value: String(track.duration || 'LIVE'), inline: true },
  );
  e.addFields(
    { name: 'Position in upcoming', value: String(position ?? '?'), inline: true },
    { name: 'Next', value: nextTitle ? String(nextTitle).slice(0, 200) : '-', inline: true },
  );
  if (requester) e.addFields({ name: 'Requested by', value: `${requester}`, inline: false });
  e.setFooter({ text: MUSIC_FOOTER });
  return e;
}

// --- Playlist/album added: unified overlay instead of plain-text ---
function playlistAddedEmbed({ title, count, first, source }, requester) {
  const badge = sourceBadge(source || first?.source);
  const e = new EmbedBuilder()
    .setColor(COLORS.accent)
    .setTitle(`📃 Playlist added${badge ? ` • ${badge}` : ''}`)
    .setDescription(
      `**${String(title || 'playlist').slice(0, 300)}**\n` +
      `Tracks added: **${count}**` +
      (first?.title ? `\nFirst: ${trackLink(first)}` : '')
    ).setTimestamp();
  if (first?.thumbnail) e.setThumbnail(first.thumbnail);
  if (requester) e.addFields({ name: 'Requested by', value: `${requester}`, inline: false });
  e.setFooter({ text: MUSIC_FOOTER });
  return e;
}

// --- Radio/live stream: unified overlay instead of plain-text ---
function liveAddedEmbed({ label, url, source }, requester) {
  const e = new EmbedBuilder()
    .setColor(COLORS.danger)
    .setTitle('📻 Live / Radio')
    .setDescription(
      `**${String(label || 'Stream').slice(0, 300)}**\n` +
      `🔴 LIVE${source && source !== 'http' ? ` • ${sourceBadge(source)}` : ''}` +
      (url ? `\n${url}` : '')
    ).setTimestamp();
  if (requester) e.addFields({ name: 'Requested by', value: `${requester}`, inline: false });
  e.setFooter({ text: MUSIC_FOOTER });
  return e;
}

// --- Bandcamp fan collection: batch of albums from purchases ---
function fanCollectionEmbed({ fanName, fanUrl, added, failed, totalTracks }, requester) {
  const lines = added.slice(0, 10).map((a, i) =>
    `\`${i + 1}.\` 💿 **${String(a.title).slice(0, 150)}**${a.band ? ` - ${String(a.band).slice(0, 100)}` : ''} (${a.count} tracks)`
  );
  const more = added.length > 10 ? `\n…and ${added.length - 10} more` : '';
  const e = new EmbedBuilder()
    .setColor(COLORS.success)
    .setTitle(`💿 Fan collection • ${String(fanName || 'Bandcamp').slice(0, 200)}`)
    .setDescription(
      `Albums/releases added: **${added.length}**, tracks: **${totalTracks}**` +
      (failed ? ` (failed: ${failed})` : '') +
      `\n\n${lines.join('\n')}${more}`.slice(0, 3800)
    ).setTimestamp();
  if (fanUrl) e.setURL(fanUrl);
  if (requester) e.addFields({ name: 'Requested by', value: `${requester}`, inline: false });
  e.setFooter({ text: MUSIC_FOOTER });
  return e;
}

// --- SoundCloud profile import: tracks / albums / likes / reposts / sets ---
function soundCloudProfileEmbed({ profileName, profileUrl, sectionLabel, added, failed, totalTracks }, requester) {
  const lines = added.slice(0, 10).map((a, i) =>
    `\`${i + 1}.\` 🟠 **${String(a.title || a.url).slice(0, 150)}**${a.band ? ` - ${String(a.band).slice(0, 100)}` : ''} (${a.count} tracks)`
  );
  const more = added.length > 10 ? `\n…and ${added.length - 10} more` : '';
  const e = new EmbedBuilder()
    .setColor(COLORS.success)
    .setTitle(`🟠 SoundCloud ${String(sectionLabel || 'Tracks')} • ${String(profileName || 'profile').slice(0, 200)}`)
    .setDescription(
      `Items added: **${added.length}**, tracks: **${totalTracks}**` +
      (failed ? ` (failed: ${failed})` : '') +
      `\n\n${lines.join('\n')}${more}`.slice(0, 3800)
    ).setTimestamp();
  if (profileUrl) e.setURL(profileUrl);
  if (requester) e.addFields({ name: 'Requested by', value: `${requester}`, inline: false });
  e.setFooter({ text: MUSIC_FOOTER });
  return e;
}

// Source badge for overlays. Empty = not shown.
const SOURCE_BADGES = {
  spotify: '🟢 Spotify', soundcloud: '🟠 SoundCloud', deezer: '🟣 Deezer',
  applemusic: '🍎 Apple Music', tidal: '⬛ Tidal', qobuz: '🔵 Qobuz',
  yandex: '🟡 Yandex', vk: '🔷 VK', youtube: '🔴 YouTube',
  bandcamp: '💿 Bandcamp', vimeo: '🎬 Vimeo', twitch: '🟪 Twitch',
  http: '🌐 HTTP', arbitrary: '🌐 Stream', file: '📄 File',
};
function sourceBadge(source) {
  return SOURCE_BADGES[String(source || '').toLowerCase()] || '';
}

// Role ping for announcements (media + news). Empty = no ping.
function announcePing() {
  try {
    const { config } = require('../config');
    return config.announceRoleId ? `<@&${config.announceRoleId}>` : '';
  } catch { return ''; }
}

// Role ping for MEDIA (YT/IG/TT). Empty = falls back to general announceRoleId.
function mediaPing() {
  try {
    const { config } = require('../config');
    const id = config.mediaRoleId || config.announceRoleId;
    return id ? `<@&${id}>` : '';
  } catch { return ''; }
}

// EN announcement templates: {role} {author} {user} {title} {link}
// roleOverride: mediaPing() for media posts, else general announcePing().
function renderTpl(tpl, vars = {}, roleOverride) {
  const role = roleOverride !== undefined ? roleOverride : announcePing();
  return String(tpl || '')
    .split('{role}').join(role)
    .replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''))
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = { COLORS, MUSIC_FOOTER, ack, baseEmbed, newsEmbed, linkButtonRows, honeypotEmbed, addedTrackEmbed, playlistAddedEmbed, liveAddedEmbed, fanCollectionEmbed, soundCloudProfileEmbed, sourceBadge, modActionEmbed, punishLogEmbed, announcePing, mediaPing, renderTpl };

// --- Mod action: unified pretty output (both in chat and log) ---
// kind: warn/unwarn/mute/unmute/kick/ban/unban/purge
const MOD_STYLE = {
  warn:   { emoji: '⚠️', color: 0xf59e0b, title: 'Warning' },
  unwarn: { emoji: '✅', color: 0x22c55e, title: 'Warning removed' },
  mute:   { emoji: '🔇', color: 0xef4444, title: 'Mute' },
  unmute: { emoji: '🔈', color: 0x22c55e, title: 'Mute removed' },
  kick:   { emoji: '👢', color: 0xf97316, title: 'Kick' },
  ban:    { emoji: '🔨', color: 0xdc2626, title: 'Ban' },
  unban:  { emoji: '✅', color: 0x22c55e, title: 'Unban' },
  purge:  { emoji: '🧹', color: 0x0ea5e9, title: 'Purge' },
};

function modActionEmbed(kind, { target, mod, reason, extra } = {}) {
  const st = MOD_STYLE[kind] || { emoji: '🛡', color: 0x7c3aed, title: kind };
  const e = new EmbedBuilder().setColor(st.color).setTitle(`${st.emoji} ${st.title}`).setTimestamp();
  const lines = [];
  if (target) lines.push(`**Target:** ${target}`);
  if (mod) lines.push(`**Moderator:** ${mod}`);
  if (reason) lines.push(`**Reason:** ${String(reason).slice(0, 500)}`);
  if (extra) lines.push(`**Details:** ${String(extra).slice(0, 500)}`);
  e.setDescription(lines.join('\n').slice(0, 3500) || '_-_');
  e.setFooter({ text: 'Haapsaly Bassline • Moderation' });
  return e;
}

// --- Honeypot/automod punishment log ---
function punishLogEmbed({ what, member, reason, excerpt }) {
  const e = new EmbedBuilder().setColor(0xff2020).setTitle(`🍯 Honeypot • ${what}`).setTimestamp()
    .setDescription(`**Who:** ${member}\n**Reason:** ${String(reason).slice(0, 500)}`.slice(0, 3500));
  if (excerpt) e.addFields({ name: 'Message', value: String(excerpt).slice(0, 900) });
  e.setFooter({ text: 'Haapsaly Bassline • Automod' });
  return e;
}
