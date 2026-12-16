const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const cmd = require('../src/commands/playfile');
const music = require('../src/modules/music/service');
const selfcheck = require('../src/utils/selfcheck');

// Stub the music engine + voice preflight so execute() runs end-to-end
// without gateway/Lavalink. music.play is looked up at call time by the
// command, and checkVoice is required lazily inside execute().
const origPlay = music.play;
const origCheckVoice = selfcheck.checkVoice;
let playArgs = null;

before(() => {
  music.play = async (client, voiceChannel, query, opts) => {
    playArgs = { voiceChannel, query, opts };
    // Mirror the engine: applyTrackDisplay rewrites info before queueing,
    // so the returned view carries the display title/author.
    return {
      kind: 'track',
      track: {
        title: opts.display.title,
        url: query,
        author: opts.display.author,
        thumbnail: '',
        durationLabel: '3:21',
        source: 'http',
        isLive: false,
      },
      position: 'Playing now',
      waitMs: 0,
      nextTitle: null,
    };
  };
  selfcheck.checkVoice = async () => ({ ok: true, problems: [] });
});

after(() => {
  music.play = origPlay;
  selfcheck.checkVoice = origCheckVoice;
});

function fakeInteraction({ file, voiceChannel, displayName, username = 'uploader' }) {
  const replies = [];
  return {
    replies,
    guildId: 'g1',
    channel: { id: 't1' },
    user: {
      id: 'u1', username, tag: `${username}#0`,
      toString() { return '<@u1>'; }, // mimic discord.js User -> mention
    },
    member: {
      displayName,
      voice: { channel: voiceChannel },
    },
    options: {
      getAttachment: () => file,
      getChannel: () => null,
    },
    async deferReply() {},
    async editReply(payload) { replies.push(payload); },
  };
}

describe('playfile command', () => {
  it('accepts a required attachment and an optional voice channel', () => {
    const j = cmd.data.toJSON();
    assert.equal(j.name, 'playfile');
    const file = j.options.find((o) => o.name === 'file');
    assert.ok(file);
    assert.equal(file.type, 11); // attachment
    assert.equal(file.required, true);
    const channel = j.options.find((o) => o.name === 'channel');
    assert.ok(channel);
    assert.equal(channel.required, false);
  });

  it('plays the attachment under its file name, credited to the uploader display name', async () => {
    playArgs = null;
    const url = 'https://cdn.discordapp.com/attachments/1/2/My%20Song.mp3?ex=1&is=2&hm=3';
    const ix = fakeInteraction({
      file: { name: 'My Song.mp3', contentType: 'audio/mpeg', url },
      voiceChannel: { id: 'v1', type: 2, guild: { id: 'g1' } },
      displayName: 'Nick',
    });
    await cmd.execute(ix, {});
    assert.equal(playArgs.query, url);
    assert.deepEqual(playArgs.opts.display, {
      title: 'My Song',
      author: 'Uploaded by Nick',
    });
    assert.equal(playArgs.opts.requester, ix.user);
    assert.equal(playArgs.opts.textChannel, ix.channel);
    const emb = ix.replies.at(-1).embeds[0].toJSON();
    assert.equal(emb.title, '➕ Added Track • 📄 File');
    assert.match(emb.description, /\[My Song\]\(https:\/\/cdn\.discordapp\.com\//);
    assert.match(emb.description, /Uploaded by Nick/);
    assert.equal(emb.fields.find((f) => f.name === 'Requested by')?.value, '<@u1>');
  });

  it('falls back to the username when the member has no display name', async () => {
    playArgs = null;
    const ix = fakeInteraction({
      file: { name: 'loop.flac', contentType: '', url: 'https://cdn.example/loop.flac' },
      voiceChannel: { id: 'v1', type: 2, guild: { id: 'g1' } },
      displayName: undefined,
      username: 'alice',
    });
    await cmd.execute(ix, {});
    assert.deepEqual(playArgs.opts.display, {
      title: 'loop',
      author: 'Uploaded by alice',
    });
  });

  it('rejects a non-audio attachment without touching the engine', async () => {
    playArgs = null;
    const ix = fakeInteraction({
      file: { name: 'notes.txt', contentType: 'text/plain', url: 'https://cdn.example/notes.txt' },
      voiceChannel: { id: 'v1', type: 2, guild: { id: 'g1' } },
      displayName: 'Nick',
    });
    await cmd.execute(ix, {});
    assert.equal(playArgs, null);
    assert.match(ix.replies.at(-1), /Attach an audio file/);
  });

  it('asks the user to join voice when there is no voice channel', async () => {
    playArgs = null;
    const ix = fakeInteraction({
      file: { name: 'song.mp3', contentType: 'audio/mpeg', url: 'https://cdn.example/song.mp3' },
      voiceChannel: null,
      displayName: 'Nick',
    });
    await cmd.execute(ix, {});
    assert.equal(playArgs, null);
    assert.match(ix.replies.at(-1), /Join a voice channel/);
  });
});
