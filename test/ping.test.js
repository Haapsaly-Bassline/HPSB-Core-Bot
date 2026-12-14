const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const cmd = require('../src/commands/ping');

describe('ping command', () => {
  it('reports websocket, API roundtrip and Lavalink latency', async () => {
    let deferred = false;
    let payload = null;
    const interaction = {
      createdTimestamp: Date.now() - 25,
      deferReply: async () => { deferred = true; },
      editReply: async (p) => { payload = p; },
    };
    const client = {
      ws: { ping: 38 },
      music: { manager: { nodeManager: { nodes: new Map([['main', { connected: true, ping: 21 }]]) } } },
    };
    await cmd.execute(interaction, client);
    assert.equal(deferred, true);
    const j = payload.embeds[0].toJSON();
    assert.equal(j.title, 'Pong!');
    assert.match(j.description, /WebSocket: \*\*38 ms\*\*/);
    assert.match(j.description, /Roundtrip: \*\*\d+ ms\*\*/);
    assert.match(j.description, /Reply: \*\*\d+ ms\*\*/);
    assert.match(j.description, /Lavalink: \*\*21 ms\*\*/);
  });

  it('works without a Lavalink node', async () => {
    let payload = null;
    const interaction = {
      createdTimestamp: Date.now() - 5,
      deferReply: async () => {},
      editReply: async (p) => { payload = p; },
    };
    await cmd.execute(interaction, { ws: { ping: -1 }, music: null });
    const j = payload.embeds[0].toJSON();
    assert.match(j.description, /WebSocket: \*\*n\/a\*\*/);
    assert.doesNotMatch(j.description, /Lavalink:/);
  });
});
