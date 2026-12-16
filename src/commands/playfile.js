const { SlashCommandBuilder } = require('discord.js');
const music = require('../modules/music/service');

const AUDIO_FILE_RE = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|webm|mp4)(\?|$)/i;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('playfile')
    .setDescription('Play an audio file attached to this command')
    .addAttachmentOption(o => o
      .setName('file')
      .setDescription('Audio attachment (mp3, m4a, aac, flac, wav, ogg, opus)')
      .setRequired(true))
    .addChannelOption(o => o
      .setName('channel')
      .setDescription('Voice channel (defaults to yours)')
      .setRequired(false)),
  async execute(interaction, client) {
    await interaction.deferReply();
    const file = interaction.options.getAttachment('file', true);
    const name = String(file.name || '');
    const type = String(file.contentType || '').toLowerCase();
    if (!type.startsWith('audio/') && !AUDIO_FILE_RE.test(name)) {
      await interaction.editReply('Attach an audio file: mp3, m4a, aac, flac, wav, ogg or opus.');
      return;
    }

    const voiceChannel = interaction.options.getChannel('channel')
      || interaction.member?.voice?.channel;
    if (!voiceChannel || ![2, 13].includes(voiceChannel.type)) {
      await interaction.editReply('Join a voice channel or stage (or specify one via the channel option).');
      return;
    }

    try {
      const { checkVoice } = require('../utils/selfcheck');
      const pre = await checkVoice(client, voiceChannel);
      if (!pre.ok) {
        await interaction.editReply(`Can't join that voice channel:\n- ${pre.problems.join('\n- ')}`);
        return;
      }
    } catch {}

    try {
      const { addedTrackEmbed } = require('../utils/embeds');
      const { stageWarning } = require('../modules/music/stage');
      const baseName = name.replace(/\.[^.]+$/, '') || name;
      const res = await music.play(client, voiceChannel, file.url, {
        requester: interaction.user,
        textChannel: interaction.channel,
        display: {
          title: baseName,
          author: `Uploaded by ${interaction.member?.displayName || interaction.user.username}`,
        },
      });
      const stageWarn = voiceChannel.type === 13 ? stageWarning(client, interaction.guildId) : '';
      await interaction.editReply({
        embeds: [addedTrackEmbed(
          {
            title: res.track.title,
            url: res.track.url || file.url,
            author: res.track.author || baseName,
            thumbnail: res.track.thumbnail,
            duration: res.track.durationLabel,
            source: 'file',
          },
          res.position, interaction.user, res.waitMs, res.nextTitle,
        )],
        content: stageWarn || undefined,
      });
    } catch (e) {
      await interaction.editReply(`Couldn't play the file: ${String(e.message || e).slice(0, 300)}`);
    }
  },
};
