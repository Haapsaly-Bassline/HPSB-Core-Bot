const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const music = require('../modules/music/service');
const { buildQueueEmbed } = require('../modules/music/queue-view');

module.exports = {
  data: new SlashCommandBuilder().setName('queue').setDescription('Show the queue'),
  async execute(interaction, client) {
    const e = buildQueueEmbed(music.queueView(client, interaction.guildId), interaction.channel?.url);
    if (!e) { await interaction.reply({ content: '📭 Queue is empty.', flags: MessageFlags.Ephemeral }); return; }
    await interaction.reply({ embeds: [e] });
  },
};
