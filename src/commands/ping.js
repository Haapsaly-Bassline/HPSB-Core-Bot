const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { COLORS } = require('../utils/embeds');
const { config } = require('../config');

function lavalinkPing(client) {
  try {
    const nodes = client.music?.manager?.nodeManager?.nodes;
    if (!nodes?.size) return null;
    const list = [...nodes.values()];
    const node = list.find((n) => n.connected) || list[0];
    const ms = Number(node?.ping ?? node?.latency);
    return Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  } catch {
    return null;
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check bot, API and Lavalink latency'),
  async execute(interaction, client) {
    const apiStart = Date.now();
    await interaction.deferReply();
    const replyMs = Math.max(0, Date.now() - apiStart);
    const created = Number(interaction.createdTimestamp);
    const roundtripMs = Number.isFinite(created) ? Math.max(0, Date.now() - created) : replyMs;
    const wsPing = Number(client.ws?.ping);
    const ws = Number.isFinite(wsPing) && wsPing >= 0 ? `${Math.round(wsPing)} ms` : 'n/a';

    const lines = [
      `WebSocket: **${ws}**`,
      `Roundtrip: **${roundtripMs} ms**`,
      `Reply: **${replyMs} ms**`,
    ];
    const lava = lavalinkPing(client);
    if (lava != null) lines.push(`Lavalink: **${lava} ms**`);

    const e = new EmbedBuilder()
      .setColor(COLORS.success)
      .setTitle('Pong!')
      .setDescription(lines.join('\n'))
      .setFooter({ text: config.botName || 'HPSB' })
      .setTimestamp();
    await interaction.editReply({ embeds: [e] });
  },
};
