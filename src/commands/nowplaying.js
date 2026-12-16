const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const music = require('../modules/music/service');

module.exports = {
  data: new SlashCommandBuilder().setName('nowplaying').setDescription('What is playing now (snapshot)'),
  async execute(interaction, client) {
    const snap = music.npSnapshot(client, interaction.guildId);
    if (!snap) { await interaction.reply({ content: '❌ Nothing is playing.', flags: MessageFlags.Ephemeral }); return; }
    // Same Components V2 card as live Now Playing, but static: note mode drops the buttons.
    const { buildContainer } = require('../modules/music/np');
    await interaction.reply({
      components: [buildContainer(snap, { note: 'Snapshot' })],
      flags: MessageFlags.IsComponentsV2,
    });
  },
};
