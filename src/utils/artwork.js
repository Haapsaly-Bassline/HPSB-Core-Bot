// Cover-art helpers shared by NP and /play responses.
// Lavalink returns artworkUrl for single YouTube videos, but playlist entries
// often carry artworkUrl: null. Derive a stable JPEG from the video id so the
// cover is never blank (hqdefault.jpg exists for every public video).
const YT_URL_ID = /(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#/]|$)/i;
const YT_ID_ONLY = /^[A-Za-z0-9_-]{11}$/;

function isYouTube(info) {
  const source = String(info?.sourceName || info?.source || '');
  if (/youtube/i.test(source)) return true;
  const url = String(info?.uri || info?.url || '');
  return /youtube\.com|youtu\.be/i.test(url);
}

function youtubeId(info) {
  const candidates = [info?.uri, info?.url, info?.identifier];
  for (const value of candidates) {
    if (typeof value !== 'string' || !value) continue;
    const m = value.match(YT_URL_ID);
    if (m) return m[1];
    if (YT_ID_ONLY.test(value)) return value;
  }
  return null;
}

function artworkUrl(info) {
  const direct = String(info?.artworkUrl || info?.thumbnail || '').trim();
  if (direct) {
    if (isYouTube(info) && /i\.ytimg\.com\/vi_webp\//i.test(direct)) {
      const id = youtubeId(info);
      if (id) return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    }
    return direct;
  }
  if (isYouTube(info)) {
    const id = youtubeId(info);
    if (id) return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  }
  return '';
}

module.exports = { artworkUrl, youtubeId, isYouTube };
