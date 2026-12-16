// Queue card shared by /queue and the Now Playing "queue" button.
const { EmbedBuilder } = require('discord.js');
const { fmtMs } = require('../../utils/music');
const { config } = require('../../config');

const LOOP_NAMES = ['Off', 'Track', 'Queue'];

function linkedTitle(title, url, fallbackUrl = '') {
  const safe = String(title || 'Unknown').slice(0, 200);
  const href = /^https?:\/\//i.test(String(url || '')) ? String(url) : fallbackUrl;
  return /^https?:\/\//i.test(String(href || '')) ? `[${safe}](${href})` : `**${safe}**`;
}

function buildQueueEmbed(v, channelUrl = '') {
  if (!v) return null;
  const list = (v.upcoming || []).map((t) => {
    const title = linkedTitle(t.title, t.url, channelUrl);
    return `${String(t.n).padStart(2, '0')} ▸ ${title} - ${t.author || ''} \`${t.durationLabel || ''}\``;
  });
  return new EmbedBuilder()
    .setColor(0x7c3aed)
    .setTitle('🎧 Queue')
    .setDescription(
      `**Now playing:** ${linkedTitle(v.current?.title || '-', v.current?.url, channelUrl)}\n\n` +
      (list.join('\n').slice(0, 3500) || '_nothing up next_'),
    )
    .setFooter({ text: `Up next: ${v.size} • Total time: ${fmtMs(v.totalMs)} • Repeat: ${LOOP_NAMES[v.repeatMode] ?? v.repeatMode} • ${config.botName}` })
    .setTimestamp();
}

module.exports = { buildQueueEmbed, LOOP_NAMES };
