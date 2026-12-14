const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { isBrokenBandcampTrack, filterPlayableTracks } = require('../src/modules/music/tracks');

const bandcamp = (identifier, extra = {}) => ({
  info: { sourceName: 'bandcamp', identifier, uri: identifier, duration: 120000, ...extra },
});

describe('Bandcamp playlist filtering', () => {
  it('drops separator entries lavaplayer turns into .bandcamp.comnull', () => {
    assert.equal(isBrokenBandcampTrack(bandcamp('https://artist.bandcamp.comnull')), true);
    assert.equal(isBrokenBandcampTrack(bandcamp('')), true);
    assert.equal(isBrokenBandcampTrack(bandcamp('https://artist.bandcamp.com/album/x')), true);
  });

  it('keeps real track pages, including custom domains', () => {
    assert.equal(isBrokenBandcampTrack(bandcamp('https://artist.bandcamp.com/track/song')), false);
    assert.equal(isBrokenBandcampTrack(bandcamp('https://music.example.com/track/song')), false);
  });

  it('never filters non-Bandcamp sources', () => {
    const sc = { info: { sourceName: 'soundcloud', identifier: 'odd-id', uri: 'odd-id' } };
    assert.equal(isBrokenBandcampTrack(sc), false);
    assert.deepEqual(filterPlayableTracks([sc]), [sc]);
  });

  it('filters a mixed album down to playable tracks', () => {
    const tracks = [
      bandcamp('https://artist.bandcamp.comnull'),
      bandcamp('https://artist.bandcamp.com/track/one'),
      { info: { sourceName: 'youtube', identifier: 'dQw4w9WgXcQ' } },
      bandcamp('https://artist.bandcamp.com/track/two', { title: 'Two' }),
    ];
    const kept = filterPlayableTracks(tracks);
    assert.equal(kept.length, 3);
    assert.equal(kept[0].info.identifier, 'https://artist.bandcamp.com/track/one');
    assert.equal(kept[2].info.title, 'Two');
  });
});
