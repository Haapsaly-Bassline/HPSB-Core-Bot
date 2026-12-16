const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ButtonStyle } = require('discord.js');
const np = require('../src/modules/music/np');
const { buildComponents, buildRow, buildContainer, handleSeekModal, handleVolumeModal, volumeModal } = np;
const { buildQueueEmbed } = require('../src/modules/music/queue-view');

const snap = {
  track: { title: 'T', url: 'https://x.test/t', author: 'A', source: 'soundcloud', isLive: false },
  positionMs: 5000,
  durationMs: 200000,
  repeatMode: 0,
  paused: false,
  volume: 100,
  size: 0,
  radioLabel: null,
};

describe('now playing components', () => {
  it('exports the seek and volume modal handlers (regression: undefined export crashed np.js)', () => {
    assert.equal(typeof handleSeekModal, 'function');
    assert.equal(typeof handleVolumeModal, 'function');
  });
  it('main row uses the V1 Unicode glyphs and reflects pause state', () => {
    const row = buildRow(snap);
    const data = row.components.map((c) => c.data);
    assert.deepEqual(data.map((c) => c.custom_id), ['np:shuffle', 'np:prev', 'np:pause', 'np:next', 'np:loop']);
    assert.equal(data[0].label, '⤮');
    assert.equal(data[1].label, '◀◀');
    assert.equal(data[2].label, '❚❚');
    assert.equal(data[3].label, '▶▶');
    assert.equal(data[4].label, '⇄');
    assert.equal(data[4].style, ButtonStyle.Secondary);
    assert.equal(buildRow({ ...snap, paused: true }).components[2].data.label, '▸');
    assert.ok(data.every((c) => !c.emoji));
  });
  it('loop button has one glyph per mode: off, track (↻¹) and queue', () => {
    const off = buildRow({ ...snap, repeatMode: 0 }).components[4].data;
    const track = buildRow({ ...snap, repeatMode: 1 }).components[4].data;
    const queue = buildRow({ ...snap, repeatMode: 2 }).components[4].data;
    assert.equal(off.label, '⇄');
    assert.equal(off.style, ButtonStyle.Secondary);
    assert.equal(track.label, '↻¹');
    assert.equal(track.style, ButtonStyle.Success);
    assert.equal(queue.label, '↻');
    assert.equal(queue.style, ButtonStyle.Primary);
  });
  it('centers the ⏹ stop button in the seek row; live gets a stop-only row', () => {
    const rows = buildComponents(snap);
    assert.equal(rows.length, 3);
    const seek = rows[1].components;
    assert.deepEqual(seek.map((c) => c.data.custom_id), ['np:seek:-30', 'np:seek:-10', 'np:stop', 'np:seek:+10', 'np:seek:+30']);
    assert.equal(seek[2].data.label, '⏹');
    assert.equal(seek[2].data.style, ButtonStyle.Danger);
    const live = { ...snap, durationMs: 0, track: { ...snap.track, isLive: true } };
    const liveRows = buildComponents(live);
    assert.equal(liveRows.length, 3);
    assert.deepEqual(liveRows[1].components.map((c) => c.data.custom_id), ['np:stop']);
    assert.deepEqual(liveRows[2].components.map((c) => c.data.custom_id), ['np:queue', 'np:volume']);
  });
  it('utility row has queue, exact-seek and a monochrome volume glyph', () => {
    const rows = buildComponents(snap);
    const utility = rows[rows.length - 1].components;
    assert.deepEqual(utility.map((c) => c.data.custom_id), ['np:queue', 'np:seekmodal', 'np:volume']);
    assert.equal(utility[0].data.label, '☰');
    assert.equal(utility[1].data.label, '⏱');
    assert.equal(utility[2].data.label, '\u{1F50A}\uFE0E'); // static speaker glyph, no "Vol N" text
    assert.ok(utility.every((c) => !c.data.emoji));
  });
  it('volume modal is prefilled with the current player volume', () => {
    const j = volumeModal(73).toJSON();
    assert.equal(j.custom_id, 'np:volmodal');
    const input = j.components[0].components[0];
    assert.equal(input.custom_id, 'volume');
    assert.equal(input.value, '73');
    assert.equal(volumeModal(999).toJSON().components[0].components[0].value, '200');
  });
  it('renders Components V2 only (legacy embed path removed)', () => {
    assert.equal(np.buildEmbed, undefined);
    assert.equal(np.componentsV2Enabled, undefined);
  });
  it('builds a compact V2 shell around the V1 layout: side cover, small title, controls', () => {
    const cover = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg';
    const withCover = {
      ...snap,
      size: 2,
      track: { ...snap.track, source: 'youtube', thumbnail: cover, requesterTag: 'u#1' },
    };
    const j = buildContainer(withCover).toJSON();
    assert.equal(j.type, 17);
    assert.equal(j.accent_color, undefined);
    assert.equal(j.components.some((c) => c.type === 12), false);
    const section = j.components.find((c) => c.type === 9);
    assert.equal(section.accessory.type, 11);
    assert.equal(section.accessory.media.url, cover);
    assert.match(section.components[0].content, /^### Now Playing.*YouTube/);
    const rows = j.components.filter((c) => c.type === 1);
    assert.equal(rows.length, 3);
    assert.ok(rows[0].components.some((c) => c.custom_id === 'np:pause'));
    assert.ok(rows[1].components.some((c) => c.custom_id === 'np:stop'));
    assert.ok(rows[2].components.some((c) => c.custom_id === 'np:queue'));
    const text = j.components.filter((c) => c.type === 10).map((c) => c.content).join('\n');
    assert.match(text, /In queue/);
    assert.match(text, /Vol: 100/);
    assert.match(text, /-# Requested by u#1/);
    const separators = j.components.filter((c) => c.type === 14);
    assert.ok(separators.length > 0);
    assert.ok(separators.every((s) => s.divider === false && s.spacing === 1));
  });
  it('omits the thumbnail accessory when there is no cover, and note mode drops buttons', () => {
    const noCover = buildContainer(snap).toJSON();
    assert.equal(noCover.components.some((c) => c.type === 9), false);
    assert.equal(noCover.components.filter((c) => c.type === 10).length, 2);
    const ended = buildContainer(snap, { note: 'Played' }).toJSON();
    assert.equal(ended.components.some((c) => c.type === 1), false);
    const text = ended.components.filter((c) => c.type === 10).map((c) => c.content).join('\n');
    assert.match(text, /Played/);
  });
  it('builds the queue card shared with /queue', () => {
    const v = {
      current: { title: 'Now', url: 'https://x.test/now' },
      upcoming: [{ n: 1, title: 'Next', url: 'https://x.test/next', author: 'A', durationLabel: '3:00' }],
      size: 1,
      totalMs: 180000,
      repeatMode: 0,
    };
    const j = buildQueueEmbed(v, 'https://discord.com/channels/1/2').toJSON();
    assert.ok(j.title.includes('Queue'));
    assert.match(j.description, /\*\*Now playing:\*\* \[Now\]/);
    assert.match(j.description, /01 ▸ \[Next\]/);
    assert.match(j.footer.text, /Up next: 1/);
  });
});
