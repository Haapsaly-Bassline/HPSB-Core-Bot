const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { artworkUrl, youtubeId } = require('../src/utils/artwork');

describe('artwork', () => {
  it('keeps artwork provided by the source', () => {
    const url = 'https://f4.bcbits.com/img/a123_10.jpg';
    assert.equal(artworkUrl({ sourceName: 'bandcamp', artworkUrl: url }), url);
    assert.equal(artworkUrl({ sourceName: 'soundcloud', thumbnail: url }), url);
  });

  it('derives a JPEG cover for YouTube playlist tracks without artwork', () => {
    const expected = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg';
    assert.equal(artworkUrl({ sourceName: 'youtube', artworkUrl: null, identifier: 'dQw4w9WgXcQ' }), expected);
    assert.equal(artworkUrl({
      sourceName: 'youtube', artworkUrl: null,
      uri: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123',
    }), expected);
    assert.equal(artworkUrl({ sourceName: 'youtube', artworkUrl: null, uri: 'https://youtu.be/dQw4w9WgXcQ' }), expected);
  });

  it('normalizes webp artwork on YouTube to a broadly supported JPEG', () => {
    assert.equal(artworkUrl({
      sourceName: 'youtube',
      artworkUrl: 'https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/maxresdefault.webp',
      identifier: 'dQw4w9WgXcQ',
    }), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  });

  it('does not invent covers for non-YouTube sources', () => {
    assert.equal(artworkUrl({ sourceName: 'soundcloud', artworkUrl: null }), '');
    assert.equal(artworkUrl({}), '');
    assert.equal(youtubeId('not-a-video'), null);
  });
});
