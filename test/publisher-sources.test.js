const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { toItems, fetchWithFallback, oldestFirst } = require('../src/modules/publisher/sources/fetch');
const { pickTargets, skippedByFilter, keyOfEv, runSync } = require('../src/modules/publisher/sources/index');
const { normalize: normalizeYt } = require('../src/modules/publisher/sources/youtube');
const { normalize: normalizeTt } = require('../src/modules/publisher/sources/tiktok');
const { normalizeWebhook: normalizeIg } = require('../src/modules/publisher/sources/instagram');
const { normalizeRelease, normalizeEvent, normalizeNews, dueReminders } = require('../src/modules/publisher/sources/hpsb');
const { verifySignature } = require('../src/modules/publisher/sources/twitch');
const { createPipeline } = require('../src/modules/publisher/pipeline');

describe('publisher sources: tolerant feed parsing', () => {
  it('parses RSS xml and JSON shapes', () => {
    const rss = `<rss><channel><item><guid>u1</guid><title>T</title><link>https://x/1</link><pubDate>2026-10-01T10:00:00Z</pubDate></item></channel></rss>`;
    assert.equal(toItems(rss)[0].uid, 'u1');
    assert.deepEqual(toItems([{ id: 'a', title: 'A' }]).map((i) => i.uid), ['a']);
    assert.deepEqual(toItems({ data: [{ slug: 's' }] }).map((i) => i.uid), ['s']);
    assert.deepEqual(toItems(null), []);
    assert.deepEqual(toItems('garbage'), []);
  });
  it('fetchWithFallback uses RSS when API fails or is empty', async () => {
    const rss = `<rss><channel><item><guid>r1</guid><title>R</title></item></channel></rss>`;
    const failHttp = { get: async () => { throw new Error('down'); } };
    const okHttp = {
      get: async (url) => ({ data: url.includes('fallback') ? rss : { data: [] } }),
    };
    const r1 = await fetchWithFallback('https://api/x', 'https://fallback/y', { http: failHttp });
    assert.equal(r1.items.length, 0);
    const r2 = await fetchWithFallback('https://api/x', 'https://fallback/y', { http: okHttp });
    assert.equal(r2.via, 'rss');
    assert.equal(r2.items[0].uid, 'r1');
  });
  it('oldestFirst orders dated chronologically', () => {
    const got = oldestFirst([
      { date: '2026-10-03T00:00:00Z', uid: 'c' },
      { date: '2026-10-01T00:00:00Z', uid: 'a' },
      { date: '', uid: 'z' },
      { date: '2026-10-02T00:00:00Z', uid: 'b' },
    ]).map((i) => i.uid);
    assert.deepEqual(got, ['a', 'b', 'c', 'z']);
  });
});

describe('publisher sources: normalized events', () => {
  it('youtube/tiktok/instagram normalize to media events', () => {
    const yt = normalizeYt({ id: 'dQw4w9WgXcQ', title: 'Hit', author: 'HPSB' });
    assert.equal(yt.source, 'youtube');
    assert.equal(yt.target, 'media');
    assert.ok(yt.url.includes('dQw4w9WgXcQ'));
    const tt = normalizeTt({ video_id: '123', desc: 'Dance', create_time: 1728000000 }, 'djuser');
    assert.equal(tt.source, 'tiktok');
    assert.ok(tt.url.includes('123'));
    const ig = normalizeIg({ id: 'm1', username: 'hpsb', caption: 'New post', shortcode: 'abc' });
    assert.equal(ig.source, 'instagram');
    assert.equal(ig.target, 'media');
    assert.equal(normalizeIg({}), null);
  });
  it('youtube type is stable video (no title sniffing)', () => {
    const a = normalizeYt({ id: 'dQw4w9WgXcQ', title: 'Best Short film ever', author: 'HPSB' });
    const b = normalizeYt({ id: 'dQw4w9WgXcQ', title: undefined, author: 'HPSB' });
    assert.equal(a.type, 'video');
    assert.equal(b.type, 'video');
  });
  it('tiktok rejects empty username, instagram strips tracking params', () => {
    assert.equal(normalizeTt({ video_id: '123', desc: 'x' }, ''), null);
    const ig = normalizeIg({ username: 'hpsb', caption: 'p', url: 'https://www.instagram.com/p/abc/?igsh=XYZ&utm_source=x' });
    assert.equal(ig.id, 'https://www.instagram.com/p/abc/');
  });
  it('hpsb release/event/news normalize to announcements', () => {
    const rel = normalizeRelease({ uid: 'r1', title: 'R', desc: 'D', raw: { artist: 'A', genre: ['bass'], year: 2026, tracks: [{ title: 't1' }] } }, {});
    assert.equal(rel.target, 'announcements');
    assert.equal(rel.metadata.artist, 'A');
    // API covers are relative paths; publisher posts need an absolute URL.
    assert.equal(
      normalizeRelease({ uid: 'r2', raw: { cover: '/uploads/cover.png' } }, {}).image,
      'https://release.hpsbassline.club/uploads/cover.png',
    );
    assert.equal(
      normalizeRelease({ uid: 'r3', raw: { cover: '/uploads/cover.png' } }, { hpsb: { releases: { baseUrl: 'https://rls.hpsbassline.club/' } } }).image,
      'https://rls.hpsbassline.club/uploads/cover.png',
    );
    assert.equal(
      normalizeRelease({ uid: 'r4', raw: { cover: 'https://cdn.test/cover.png' } }, {}).image,
      'https://cdn.test/cover.png',
    );
    const ev = normalizeEvent({ uid: 'e1', title: 'E', raw: { name: 'Party', location: 'Haapsalu' } }, {});
    assert.equal(ev.type, 'event');
    assert.equal(ev.metadata.location, 'Haapsalu');
    const nw = normalizeNews({ uid: 'n1', title: 'N', desc: 'D' });
    assert.equal(nw.type, 'news');
  });
  it('dueReminders fires 24h/1h tiers once, ignores dateless', () => {
    const now = Date.now();
    const mk = (id, ms) => ({ id, metadata: { startMs: ms } });
    const items = [mk('past', now - 1000), mk('soon1h', now + 30 * 60 * 1000), mk('soon24h', now + 20 * 3600 * 1000), { id: 'nostart', metadata: {} }];
    const { due, noStart } = dueReminders(items, { soon1h: ['24h'] });
    assert.deepEqual(due.map((d) => d.ev.id + d.tier).sort(), ['soon1h1h', 'soon24h24h']);
    assert.equal(noStart, 1);
    // Fresh event <1h out still owes the 24h notice first.
    const fresh = dueReminders([mk('f', now + 30 * 60 * 1000)], {});
    assert.deepEqual(fresh.due.map((d) => d.tier), ['24h', '1h']);
  });
});

describe('publisher sources: pickTargets + filters', () => {
  const evs = [
    { source: 'hpsb', type: 'news', id: 'c', publishedAt: '2026-10-03T10:00:00Z' },
    { source: 'hpsb', type: 'news', id: 'a', publishedAt: '2026-10-01T10:00:00Z' },
    { source: 'hpsb', type: 'news', id: 'b', publishedAt: '2026-10-02T10:00:00Z' },
  ];
  it('republish returns known oldest-first, caps at 25', () => {
    const known = new Set(evs.map(keyOfEv));
    assert.deepEqual(pickTargets(evs, known, { republish: 10 }).map((e) => e.id), ['a', 'b', 'c']);
    assert.equal(pickTargets(evs, known, { republish: 2 }).length, 2);
    const many = Array.from({ length: 30 }, (_, i) => ({ source: 's', type: 't', id: 'u' + i, publishedAt: '2026-10-05T10:00:00Z' }));
    assert.equal(pickTargets(many, new Set(many.map(keyOfEv)), { republish: 99 }).length, 25);
  });
  it('default returns unseen capped at 5, backfill takes newest N', () => {
    const got = pickTargets(evs, new Set(['hpsb:news:a']), {}).map((e) => e.id);
    assert.deepEqual(got, ['c', 'b']);
    const three = [...evs, { source: 'hpsb', type: 'news', id: 'd', publishedAt: '2026-10-04T10:00:00Z' }];
    assert.deepEqual(pickTargets(three, new Set(), { backfill: 2 }).map((e) => e.id), ['c', 'd']);
  });
  it('skippedByFilter honors aliases', () => {
    assert.equal(skippedByFilter(null, 'news'), false);
    assert.equal(skippedByFilter({ sources: 'hpsb' }, 'news'), false);
    assert.equal(skippedByFilter({ sources: 'news' }, 'releases'), true);
    assert.equal(skippedByFilter({ sources: 'youtube' }, 'tiktok'), true);
    assert.equal(skippedByFilter({ sources: 'all' }, 'tiktok'), false);
  });
});

describe('publisher sources: twitch webhook security', () => {
  const secret = 'testsecret123';
  const body = JSON.stringify({ subscription: { type: 'stream.online' }, event: { id: 's1' } });
  const hdrs = (sig) => ({
    'twitch-eventsub-message-id': 'msg1',
    'twitch-eventsub-message-timestamp': new Date().toISOString(),
    'twitch-eventsub-message-signature': sig,
  });
  const sign = () => 'sha256=' + crypto.createHmac('sha256', secret).update('msg1' + hdrs('').__ts + body).digest('hex');
  it('accepts valid signature, rejects forged/stale/empty', () => {
    const ts = new Date().toISOString();
    const good = 'sha256=' + crypto.createHmac('sha256', secret).update('msg1' + ts + body).digest('hex');
    const h = { 'twitch-eventsub-message-id': 'msg1', 'twitch-eventsub-message-timestamp': ts, 'twitch-eventsub-message-signature': good };
    assert.equal(verifySignature(secret, h, body), true);
    assert.equal(verifySignature(secret, { ...h, 'twitch-eventsub-message-signature': 'sha256=dead' }, body), false);
    assert.equal(verifySignature(secret, { ...h, 'twitch-eventsub-message-timestamp': '2020-01-01T00:00:00Z' }, body), false);
    assert.equal(verifySignature('', h, body), false);
    assert.equal(verifySignature(secret, {}, body), false);
    void sign;
  });
});

describe('publisher sources: runSync through pipeline', () => {
  const TMP = 'data/store.publisher-sources.test.tmp.json';
  const store = require('../src/utils/store');
  before(() => { store._useFile(TMP); });
  after(() => {
    store._useFile(null);
    if (fs.existsSync(TMP)) fs.unlinkSync(TMP);
  });

  const rss2 = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:videoId>VIDNEW12345</yt:videoId><title>New vid</title><published>2026-10-02T10:00:00Z</published></entry><entry><yt:videoId>VIDOLD12345</yt:videoId><title>Old vid</title><published>2026-10-01T10:00:00Z</published></entry></feed>`;
  const fakeHttp = { get: async () => ({ data: rss2 }) };
  const baseCfg = {
    announceRoleId: '', mediaRoleId: '',
    publisher: { announcementsChannelId: 'ANN', mediaChannelId: 'MED', sources: { youtube: true, tiktok: false, instagram: false, hpsb: false } },
    reposter: { youtube: [{ key: 'yt1', channelId: 'MED' }], tiktok: [], instagram: [], youtubeApiKey: '' },
    hpsb: { pollMinutes: 5, releases: {}, events: {}, posts: {} },
    webhook: {},
  };

  it('first run remembers, republish posts oldest-first, duplicates suppressed', async () => {
    const sent = [];
    const p = createPipeline({
      client: {}, config: baseCfg, log: { warn() {} },
      sender: async (ch, payload) => { sent.push({ ch, desc: payload.embeds[0].toJSON().description }); return { id: 'm' }; },
    });
    const run = p.start();
    try {
      const first = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp });
      assert.equal(first.youtube.found, 2);
      assert.equal(first.youtube.posted, 0);
      const second = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp });
      assert.equal(second.youtube.posted, 0);
      const rep = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp, republish: 2 });
      assert.equal(rep.youtube.posted, 2);
      assert.equal(sent.length, 2);
      assert.equal(sent[0].ch, 'MED');
      assert.ok(sent[0].desc.includes('Old vid'));
      assert.ok(sent[1].desc.includes('New vid'));
      // webhook + polling same item -> one message: manual re-ingest dedupes
      const dup = await p.ingest({ source: 'youtube', type: 'video', id: 'VIDOLD12345', title: 'Old vid' });
      assert.equal(dup.ok, false);
    } finally {
      p.stop();
      await run;
    }
  });

  it('disabled and unconfigured sources report state, never fetch', async () => {
    const p = createPipeline({ client: {}, config: baseCfg, log: { warn() {} }, sender: async () => ({ id: 'm' }) });
    const run = p.start();
    try {
      const offCfg = { ...baseCfg, publisher: { ...baseCfg.publisher, sources: { ...baseCfg.publisher.sources, youtube: false } } };
      const r1 = await runSync(p, offCfg, { sources: 'youtube', http: fakeHttp });
      assert.equal(r1.youtube.disabled, true);
      const noMap = { ...baseCfg, reposter: { ...baseCfg.reposter, youtube: [] } };
      const r2 = await runSync(p, noMap, { sources: 'youtube', http: fakeHttp });
      assert.equal(r2.youtube.unavailable, true);
      const igCfg = { ...baseCfg, publisher: { ...baseCfg.publisher, sources: { ...baseCfg.publisher.sources, instagram: true } } };
      const r3 = await runSync(p, igCfg, { sources: 'instagram' });
      assert.equal(r3.instagram.unavailable, true);
    } finally {
      p.stop();
      await run;
    }
  });

  it('baseline boot pass remembers everything, posts nothing', async () => {
    const sent = [];
    const p = createPipeline({
      client: {}, config: baseCfg, log: { warn() {} },
      sender: async (ch) => { sent.push(ch); return { id: 'm' }; },
    });
    const run = p.start();
    try {
      // Fresh pipeline (nothing seen) + baseline: even unseen items are only remembered.
      const r = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp, baseline: true });
      assert.equal(r.youtube.found, 2);
      assert.equal(r.youtube.posted, 0);
      assert.equal(sent.length, 0);
      // And the next normal pass finds nothing new (baseline persisted in-memory).
      const r2 = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp });
      assert.equal(r2.youtube.posted, 0);
    } finally {
      p.stop();
      await run;
    }
  });

  it('empty fetch carries a note explaining why (not just 0)', async () => {
    const dead = { get: async () => { throw new Error('blocked by remote host'); } };
    const p = createPipeline({ client: {}, config: baseCfg, log: { warn() {} }, sender: async () => ({ id: 'm' }) });
    const run = p.start();
    try {
      const r = await runSync(p, baseCfg, { sources: 'youtube', http: dead, republish: 5 });
      assert.equal(r.youtube.found, 0);
      assert.ok(r.youtube.note && r.youtube.note.includes('blocked by remote host'));
    } finally {
      p.stop();
      await run;
    }
  });

  it('missing mode reposts what the channel lost (seen-memory ignored)', async () => {
    const sent = [];
    // Channel history contains only the NEW video -- OLD was wiped with the channel.
    const history = [
      { content: '', embeds: [{ url: 'https://www.youtube.com/watch?v=VIDNEW12345', title: 'New vid', description: '' }], components: [] },
    ];
    const fakeClient = {
      channels: {
        fetch: async () => ({
          isTextBased: () => true,
          messages: { fetch: async () => history },
        }),
      },
    };
    const p = createPipeline({
      client: {}, config: baseCfg, log: { warn() {} },
      sender: async (ch, payload) => { sent.push(payload.embeds[0].toJSON().description); return { id: 'm' }; },
    });
    const run = p.start();
    try {
      // Baseline first: everything remembered (simulates pre-wipe state).
      await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp });
      // Normal sync: nothing new -> posted 0.
      const normal = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp });
      assert.equal(normal.youtube.posted, 0);
      // Missing mode: OLD is gone from the channel -> reposted oldest-first.
      const miss = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp, missing: true, missingLimit: 25, client: fakeClient });
      assert.equal(miss.youtube.found, 2);
      assert.equal(miss.youtube.posted, 1);
      assert.equal(sent.length, 1);
      assert.ok(sent[0].includes('Old vid'));
    } finally {
      p.stop();
      await run;
    }
  });

  it('missing mode refuses blind repost when history is unreadable', async () => {
    const sent = [];
    const blindClient = { channels: { fetch: async () => null } };
    const p = createPipeline({
      client: {}, config: baseCfg, log: { warn() {} },
      sender: async () => { sent.push(1); return { id: 'm' }; },
    });
    const run = p.start();
    try {
      const r = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp, missing: true, client: blindClient });
      assert.equal(r.youtube.posted, 0);
      assert.ok(r.youtube.error && r.youtube.error.includes('history'));
      assert.equal(sent.length, 0);
    } finally {
      p.stop();
      await run;
    }
  });

  it('missing mode: tracked+changed edits in place, same skips, deleted reposts', async () => {
    const edited = [];
    const sent = [];
    const liveMsg = { id: 'msg-live', edit: async (p) => { edited.push(p); return {}; } };
    const fakeClient = {
      channels: {
        fetch: async () => ({
          isTextBased: () => true,
          messages: {
            fetch: async (arg) => {
              if (typeof arg === 'string') {
                if (arg === 'msg-live') return liveMsg;
                const err = new Error('Unknown Message');
                err.code = 10008;
                throw err; // msg-gone was deleted
              }
              return []; // history scan: empty channel
            },
          },
        }),
      },
    };
    const p = createPipeline({
      client: {}, config: baseCfg, log: { warn() {} },
      sender: async (ch, payload) => { sent.push(payload); return { id: 'msg-new' }; },
    });
    const run = p.start();
    try {
      // Seed tracking: OLD (stale hash) still in channel; the feed version
      // differs -> must EDIT in place, not repost.
      p.posted['youtube:video:VIDOLD12345'] = { channelId: 'MED', messageId: 'msg-live', hash: 'stale-hash' };
      p.dedup.commit('youtube:video:VIDOLD12345');
      const r = await runSync(p, baseCfg, {
        sources: 'youtube', http: fakeHttp, missing: true, missingLimit: 25, client: fakeClient,
      });
      assert.equal(r.youtube.found, 2);
      assert.equal(edited.length, 1, 'changed post edited, not reposted');
      assert.equal(r.youtube.updated, 1);
      // VIDNEW12345 untracked + absent from empty history -> posted new.
      assert.equal(sent.length, 1);
      assert.equal(r.youtube.posted, 1);
      // Mapping hash refreshed to the edited content (no longer stale).
      assert.ok(p.posted['youtube:video:VIDOLD12345'].hash
        && p.posted['youtube:video:VIDOLD12345'].hash !== 'stale-hash');
    } finally {
      p.stop();
      await run;
    }
  });

  it('missing mode: tracked+gone reposts as new and prunes mapping', async () => {
    const sent = [];
    const goneHttp = {
      get: async () => ({ data: '<feed><entry><yt:videoId>VIDGONE12345</yt:videoId><title>Gone vid</title><published>2026-10-04T10:00:00Z</published></entry></feed>' }),
    };
    const fakeClient = {
      channels: {
        fetch: async () => ({
          isTextBased: () => true,
          messages: {
            fetch: async (arg) => {
              if (typeof arg === 'string') {
                const err = new Error('Unknown Message');
                err.code = 10008;
                throw err;
              }
              return [];
            },
          },
        }),
      },
    };
    const p = createPipeline({
      client: {}, config: baseCfg, log: { warn() {} },
      sender: async (ch, payload) => { sent.push(payload); return { id: 'msg-reborn' }; },
    });
    const run = p.start();
    try {
      p.posted['youtube:video:VIDGONE12345'] = { channelId: 'MED', messageId: 'msg-gone', hash: 'old' };
      p.dedup.commit('youtube:video:VIDGONE12345');
      const r = await runSync(p, baseCfg, {
        sources: 'youtube', http: goneHttp, missing: true, missingLimit: 25, client: fakeClient,
      });
      assert.equal(r.youtube.found, 1);
      assert.equal(sent.length, 1, 'deleted post reposted as new');
      assert.equal(r.youtube.posted, 1);
      assert.equal(p.posted['youtube:video:VIDGONE12345'].messageId, 'msg-reborn', 'mapping points at the new message');
    } finally {
      p.stop();
      await run;
    }
  });

  it('pruneTrackedMessage drops only matching entries', async () => {
    const { saveState, loadState, pruneTrackedMessage } = require('../src/modules/publisher/state');
    await saveState({ seen: [], posts: {
      a: { channelId: 'C', messageId: 'm1', hash: 'h' },
      b: { channelId: 'C', messageId: 'm2', hash: 'h' },
    } });
    assert.equal(await pruneTrackedMessage('m1'), true);
    assert.deepEqual(Object.keys(loadState().posts), ['b']);
    assert.equal(await pruneTrackedMessage('nope'), false);
    assert.equal(await pruneTrackedMessage(''), false);
    await saveState({ seen: [], posts: {} });
  });

  it('withTimeout rejects hung promises, passes fast ones', async () => {
    const { withTimeout, sleep } = require('../src/utils/timeout');
    assert.equal(await withTimeout(Promise.resolve(42), 500, 'fast'), 42);
    await assert.rejects(withTimeout(new Promise(() => {}), 30, 'hung'), /hung timed out/);
    const t0 = Date.now();
    await sleep(20);
    assert.ok(Date.now() - t0 >= 15);
  });

  it('discord source override beats .env, reset restores', async () => {
    const { setSourceOverride, resetSourceOverride, isSourceOn, effectiveSources } = require('../src/modules/publisher/source-state');
    const p = createPipeline({ client: {}, config: baseCfg, log: { warn() {} }, sender: async () => ({ id: 'm' }) });
    const run = p.start();
    try {
      // No override: cfg says on.
      assert.equal(isSourceOn('youtube'), true);
      await setSourceOverride('youtube', false);
      assert.equal(isSourceOn('youtube'), false);
      assert.equal(effectiveSources().youtube, false);
      const r = await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp });
      assert.equal(r.youtube.disabled, true);
      // Override on beats cfg-level off.
      const cfgOff = { ...baseCfg, publisher: { ...baseCfg.publisher, sources: { ...baseCfg.publisher.sources, youtube: false } } };
      await setSourceOverride('youtube', true);
      const r2 = await runSync(p, cfgOff, { sources: 'youtube', http: fakeHttp });
      assert.ok(!r2.youtube.disabled, 'override on must beat cfg off');
      assert.equal(r2.youtube.found, 2);
      await resetSourceOverride('youtube');
      assert.equal(isSourceOn('youtube'), true); // real .env PUBLISHER_YOUTUBE=on
      await assert.rejects(setSourceOverride('nope', true), /unknown source/);
    } finally {
      const { resetSourceOverride: reset } = require('../src/modules/publisher/source-state');
      await reset('youtube').catch(() => {});
      p.stop();
      await run;
    }
  });

  it('youtube live: redirect to watch = live, channel page = offline', async () => {
    const { checkYoutubeLive, watchIdFromUrl } = require('../src/modules/publisher/sources/youtube-live');
    assert.equal(watchIdFromUrl('https://www.youtube.com/watch?v=VIDLIVE1234'), 'VIDLIVE1234');
    assert.equal(watchIdFromUrl('https://www.youtube.com/channel/UCxxx/live'), '');
    const liveHttp = {
      get: async (url) => {
        if (String(url).includes('/oembed')) return { data: { title: 'Big Stream', author_name: 'HPSB' } };
        return { data: '', request: { res: { responseUrl: 'https://www.youtube.com/watch?v=VIDLIVE1234' } } };
      },
    };
    const [on] = await checkYoutubeLive({ channels: [{ key: 'yt1' }], http: liveHttp });
    assert.equal(on.live, true);
    assert.equal(on.videoId, 'VIDLIVE1234');
    assert.equal(on.title, 'Big Stream');
    const offHttp = {
      get: async () => ({ data: '', request: { res: { responseUrl: 'https://www.youtube.com/channel/yt1/live' } } }),
    };
    const [off] = await checkYoutubeLive({ channels: [{ key: 'yt1' }], http: offHttp });
    assert.equal(off.live, false);
  });

  it('youtube live: redirect is primary even with key (zero quota)', async () => {
    const { checkYoutubeLive } = require('../src/modules/publisher/sources/youtube-live');
    let searchCalls = 0;
    const http = {
      get: async (url) => {
        if (String(url).includes('/oembed')) return { data: { title: 'Big Stream', author_name: 'HPSB' } };
        if (String(url).includes('googleapis')) { searchCalls++; return { data: { items: [] } }; }
        return { data: '', request: { res: { responseUrl: 'https://www.youtube.com/watch?v=VIDLIVE1234' } } };
      },
    };
    const [st] = await checkYoutubeLive({ channels: [{ key: 'yt1' }], apiKey: 'KEY', http });
    assert.equal(st.live, true);
    assert.equal(st.videoId, 'VIDLIVE1234');
    assert.equal(searchCalls, 0);
  });

  it('youtube live: API is fallback only on redirect transport failure', async () => {
    const { checkYoutubeLive } = require('../src/modules/publisher/sources/youtube-live');
    const http = {
      get: async (url) => {
        if (String(url).includes('googleapis')) {
          return { data: { items: [{ id: { videoId: 'APILIVE12345' }, snippet: { title: 'API Live', channelTitle: 'HPSB' } }] } };
        }
        throw new Error('net down');
      },
    };
    const [st] = await checkYoutubeLive({ channels: [{ key: 'yt1' }], apiKey: 'KEY', http });
    assert.equal(st.live, true);
    assert.equal(st.videoId, 'APILIVE12345');
    // No key + dead redirect = offline with error, no crash.
    const [off] = await checkYoutubeLive({ channels: [{ key: 'yt1' }], http });
    assert.equal(off.live, false);
    assert.ok(off.error);
  });

  it('pollLive announces youtube live and ends after 2 misses', async () => {
    const sched = require('../src/modules/publisher/scheduler');
    sched._clearLiveMisses();
    const liveHttp = {
      get: async (url) => {
        if (String(url).includes('/oembed')) return { data: { title: 'Big Stream', author_name: 'HPSB' } };
        return { data: '', request: { res: { responseUrl: 'https://www.youtube.com/watch?v=VIDLIVE1234' } } };
      },
    };
    const offHttp = {
      get: async () => ({ data: '', request: { res: { responseUrl: 'https://www.youtube.com/channel/yt1/live' } } }),
    };
    const online = [];
    const offline = [];
    const deps = (http) => ({
      http,
      onOnline: async (ref, ev) => { online.push({ ref, ev }); },
      onOffline: async () => { offline.push(1); },
    });
    const pipe = { getLive: () => ({ youtube: null, twitch: null, discord: null }) };
    await sched.pollLive(pipe, baseCfg, deps(liveHttp));
    assert.equal(online.length, 1);
    assert.equal(online[0].ev.source, 'youtube');
    assert.equal(online[0].ev.type, 'live');
    assert.equal(online[0].ref.videoId, 'VIDLIVE1234');
    // Offline needs 2 consecutive misses while youtube side is live.
    const livePipe = { getLive: () => ({ youtube: { live: true, videoId: 'VIDLIVE1234' }, twitch: null, discord: null }) };
    await sched.pollLive(livePipe, baseCfg, deps(offHttp));
    assert.equal(offline.length, 0);
    await sched.pollLive(livePipe, baseCfg, deps(offHttp));
    assert.equal(offline.length, 1);
    sched._clearLiveMisses();
  });

  it('live formatter is shared for youtube and twitch', () => {
    const { format } = require('../src/modules/publisher/formatter');
    const btns = [{ label: 'YouTube', url: 'https://youtu.be/x' }, { label: 'Twitch', url: 'https://twitch.tv/x' }];
    const yt = format({ source: 'youtube', type: 'live', id: 'v', title: 'Friday Set', author: 'HPSB', url: 'https://youtu.be/x' }, { liveButtons: btns }).embed.toJSON();
    assert.ok(yt.title.includes('Friday Set') && yt.title.includes('🔴'));
    assert.ok(yt.description.includes('is live now'));
    const tw = format({ source: 'twitch', type: 'live', id: 's', title: 'Late Stream', author: 'HPSB', url: 'https://twitch.tv/x' }, { liveButtons: btns }).embed.toJSON();
    assert.ok(tw.title.includes('Late Stream'));
  });

  it('np controls use V1 Unicode labels; publisher buttons stay monochrome', () => {
    // The V1 row was text-only monochrome glyphs; keep that in the V2 shell.
    // Publisher buttons also avoid color emoji (inconsistent across clients).
    const emojiRe = /[\u{1F300}-\u{1FAFF}\uFE0F]/u;
    const { buildRow } = require('../src/modules/music/np');
    for (const b of buildRow({ paused: false, repeatMode: 0 }).components) {
      const j = b.toJSON();
      assert.ok(j.label, `np button label missing: ${j.custom_id}`);
      assert.ok(!j.emoji, `np button must not use an emoji icon: ${j.custom_id}`);
      assert.ok(!emojiRe.test(j.label), `np label must be monochrome: ${j.label}`);
    }
    const { format } = require('../src/modules/publisher/formatter');
    const { liveButtons } = require('../src/modules/publisher/live');
    for (const ev of [
      { source: 'youtube', type: 'video', id: 'v', title: 'T' },
      { source: 'instagram', type: 'post', id: 'i', title: 'T' },
      { source: 'tiktok', type: 'video', id: 't', title: 'T' },
    ]) {
      const { components } = format(ev);
      for (const row of components) {
        for (const bb of row.components || []) {
          const bj = typeof bb.toJSON === 'function' ? bb.toJSON() : bb;
          assert.ok(!emojiRe.test(bj.label || ''), `media button label: ${bj.label}`);
        }
      }
    }
    for (const l of liveButtons({ youtube: { url: 'https://youtu.be/x' }, twitch: { url: 'https://twitch.tv/x' } }, {})) {
      assert.ok(!emojiRe.test(l.label), `live button label: ${l.label}`);
    }
  });

  it('live state: same id is noop, offline is channel-scoped', () => {
    const live = require('../src/modules/publisher/live');
    const st = live.blank();
    assert.equal(live.applyOnline(st, 'youtube', { videoId: 'v1', url: 'u', channelId: 'cA' }), 'create');
    st.discord = { channelId: 'c', messageId: 'm' };
    assert.equal(live.applyOnline(st, 'youtube', { videoId: 'v1', url: 'u', channelId: 'cA' }), 'noop');
    assert.equal(live.applyOnline(st, 'youtube', { videoId: 'v2', url: 'u2', channelId: 'cA' }), 'update');
    // Channel B going offline must not end channel A's stream.
    assert.equal(live.applyOffline(st, 'youtube', 'cB'), 'noop');
    assert.equal(live.isLive(st), true);
    assert.equal(live.applyOffline(st, 'youtube', 'cA'), 'ended');
  });

  it('concurrent force syncs: second gets busy-out, no double post', async () => {
    const sent = [];
    const p = createPipeline({
      client: {}, config: baseCfg, log: { warn() {} },
      sender: async () => { sent.push(1); await new Promise((r) => setTimeout(r, 50)); return { id: 'm' }; },
    });
    const run = p.start();
    try {
      await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp });
      const [a, b] = await Promise.all([
        runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp, republish: 5 }),
        runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp, republish: 5 }),
      ]);
      const posted = [a.youtube.posted, b.youtube.posted].sort();
      // Exactly one ran (posted 2); the other was turned away with an error.
      assert.deepEqual(posted, [0, 2]);
      const errs = [a.youtube.error, b.youtube.error].filter(Boolean);
      assert.equal(errs.length, 1);
      assert.equal(sent.length, 2);
    } finally {
      p.stop();
      await run;
    }
  });

  it('missing budget is shared across sources in one run', async () => {
    const sent = [];
    const p = createPipeline({
      client: {}, config: baseCfg, log: { warn() {} },
      sender: async () => { sent.push(1); return { id: 'm' }; },
    });
    const run = p.start();
    try {
      await runSync(p, baseCfg, { sources: 'youtube', http: fakeHttp });
      const history = [];
      const fakeClient = {
        channels: { fetch: async () => ({ isTextBased: () => true, messages: { fetch: async () => history } }) },
      };
      // Separate runs get separate budgets: a pre-seeded _missingBudget caps
      // this run (as if sibling sources already spent the shared budget).
      const mkOpts = (extra) => ({ sources: 'youtube', http: fakeHttp, missing: true, missingLimit: 25, client: fakeClient, ...extra });
      const r1 = await runSync(p, baseCfg, mkOpts({ _missingBudget: 1 }));
      assert.equal(r1.youtube.found, 2);
      assert.equal(r1.youtube.posted, 1);
      // Fresh budget restores the full allowance -- but the already-posted
      // video is now tracked+unchanged, so only the other one goes out.
      const r2 = await runSync(p, baseCfg, mkOpts());
      assert.equal(r2.youtube.posted, 1);
      assert.equal(sent.length, 2);
    } finally {
      p.stop();
      await run;
    }
  });
});
