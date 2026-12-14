const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildComponents, buildRow, buildContainer, handleSeekModal, componentsV2Enabled } = require('../src/modules/music/np');

const snap = {
  track: { title: 'T', url: 'https://x.test/t', author: 'A', source: 'soundcloud', isLive: false },
  positionMs: 5000,
  durationMs: 200000,
  repeatMode: 0,
  paused: false,
  size: 0,
  radioLabel: null,
};

describe('now playing components', () => {
  it('exports the seek modal handler (regression: undefined export crashed np.js)', () => {
    assert.equal(typeof handleSeekModal, 'function');
  });
  it('main row has the five playback buttons', () => {
    assert.equal(buildRow(snap).components.length, 5);
  });
  it('adds the seek row for normal tracks', () => {
    const rows = buildComponents(snap);
    assert.equal(rows.length, 2);
    const ids = rows[1].components.map((c) => c.data.custom_id);
    assert.deepEqual(ids, ['np:seek:-30', 'np:seek:-10', 'np:seek:+10', 'np:seek:+30', 'np:seekmodal']);
  });
  it('hides the seek row for live streams', () => {
    const live = { ...snap, durationMs: 0, track: { ...snap.track, isLive: true } };
    assert.equal(buildComponents(live).length, 1);
  });
  it('defaults to Components V2 and keeps a legacy embed opt-out', () => {
    assert.equal(componentsV2Enabled(undefined), true);
    assert.equal(componentsV2Enabled(''), true);
    assert.equal(componentsV2Enabled('on'), true);
    assert.equal(componentsV2Enabled('off'), false);
    assert.equal(componentsV2Enabled('false'), false);
    assert.equal(componentsV2Enabled('0'), false);
  });
  it('builds a Components V2 now playing container with cover and buttons', () => {
    const cover = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg';
    const withCover = {
      ...snap,
      size: 2,
      track: { ...snap.track, source: 'youtube', thumbnail: cover, requesterTag: 'u#1' },
    };
    const j = buildContainer(withCover).toJSON();
    assert.equal(j.type, 17);
    assert.equal(j.accent_color, 0x1db954);
    const section = j.components.find((c) => c.type === 9);
    assert.match(section.components[0].content, /Now Playing.*YouTube/);
    assert.equal(section.accessory.type, 11);
    assert.equal(section.accessory.media.url, cover);
    const rows = j.components.filter((c) => c.type === 1);
    assert.equal(rows.length, 2);
    assert.ok(rows[0].components.some((c) => c.custom_id === 'np:pause'));
    const text = j.components.filter((c) => c.type === 10).map((c) => c.content).join('\n');
    assert.match(text, /In queue/);
    assert.match(text, /Requested by u#1/);
  });
  it('omits the thumbnail accessory when there is no cover, and note mode drops buttons', () => {
    const noCover = buildContainer(snap).toJSON();
    assert.equal(noCover.components.some((c) => c.type === 9), false);
    assert.equal(noCover.components.filter((c) => c.type === 10).length, 2);
    const ended = buildContainer(snap, { note: 'Played' }).toJSON();
    assert.equal(ended.components.some((c) => c.type === 1), false);
    const text = ended.components.filter((c) => c.type === 10).map((c) => c.content).join('\n');
    assert.match(text, /Played •/);
  });
});
