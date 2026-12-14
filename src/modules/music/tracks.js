// Bandcamp album pages can contain section headings ("▼ BABY 01 ▼",
// "+++++") in `trackinfo`. They have no title_link/file, so lavaplayer builds
// tracks with identifier "https://artist.bandcamp.comnull" and duration 0.
// They cannot play; drop them before queueing so an album starts at track 1.
function isBandcamp(info) {
  const source = String(info?.sourceName || info?.source || '');
  if (/bandcamp/i.test(source)) return true;
  const id = String(info?.identifier || info?.uri || info?.url || '');
  return /bandcamp\.com/i.test(id);
}

function isBrokenBandcampTrack(track) {
  const info = track?.info || track || {};
  if (!isBandcamp(info)) return false;
  const id = String(info.identifier || info.uri || info.url || '');
  if (!id || /\.bandcamp\.comnull$/i.test(id)) return true;
  // Real Bandcamp track pages are /track/<slug>; albums are expanded to tracks.
  // Requiring the /track/ path also keeps custom-domain artist URLs.
  return !/\/track\//i.test(id);
}

// Keep every non-Bandcamp track and only playable Bandcamp tracks.
function filterPlayableTracks(tracks) {
  return (Array.isArray(tracks) ? tracks : []).filter((t) => !isBrokenBandcampTrack(t));
}

module.exports = { isBrokenBandcampTrack, filterPlayableTracks };
