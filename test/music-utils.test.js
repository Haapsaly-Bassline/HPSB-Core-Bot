const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseDuration, fmtMs, progressBar, parseSeekInput } = require('../src/utils/music');

describe('music utils', () => {
  it('parseDuration handles m:ss, h:mm:ss, LIVE and numbers', () => {
    assert.equal(parseDuration('1:30'), 90000);
    assert.equal(parseDuration('1:02:09'), 3729000);
    assert.equal(parseDuration('LIVE'), 0);
    assert.equal(parseDuration(''), 0);
    assert.equal(parseDuration(5000), 5000);
    assert.equal(parseDuration('nope'), 0);
  });
  it('fmtMs formats and LIVE-guards', () => {
    assert.equal(fmtMs(0), 'LIVE');
    assert.equal(fmtMs(-5), 'LIVE');
    assert.equal(fmtMs(90000), '1:30');
    assert.equal(fmtMs(3729000), '1:02:09');
  });
  it('progressBar renders ▰/▱ cells, never NaNs and clamps', () => {
    const live = progressBar(0, 0, 10);
    assert.ok(!/NaN/.test(live));
    assert.equal(live, '▱'.repeat(10));
    const mid = progressBar(50, 100, 10);
    assert.equal(mid, '▰▰▰▰▰▱▱▱▱▱');
    assert.equal(mid.length, 10);
    assert.equal(progressBar(1, 3, 15), '▰▰▰▰▰▱▱▱▱▱▱▱▱▱▱');
    assert.equal(progressBar(999, 100, 10), progressBar(100, 100, 10));
    assert.equal(progressBar(100, 100, 10), '▰'.repeat(10));
  });
  it('parseSeekInput handles absolute and relative positions', () => {
    assert.deepEqual(parseSeekInput('1:30'), { ms: 90000, relative: false });
    assert.deepEqual(parseSeekInput('90'), { ms: 90000, relative: false });
    assert.deepEqual(parseSeekInput('90s'), { ms: 90000, relative: false });
    assert.deepEqual(parseSeekInput('1.5s'), { ms: 1500, relative: false });
    assert.deepEqual(parseSeekInput('+30', { currentMs: 60000 }), { ms: 90000, relative: true });
    assert.deepEqual(parseSeekInput('-15', { currentMs: 30000 }), { ms: 15000, relative: true });
    assert.deepEqual(parseSeekInput('+1:30', { currentMs: 0 }), { ms: 90000, relative: true });
    assert.deepEqual(parseSeekInput('0:00'), { ms: 0, relative: false });
  });
  it('parseSeekInput clamps to the track and rejects garbage', () => {
    assert.equal(parseSeekInput('-60', { currentMs: 30000 }).ms, 0);
    assert.equal(parseSeekInput('+999', { currentMs: 60000, durationMs: 100000 }).ms, 100000);
    assert.equal(parseSeekInput('abc'), null);
    assert.equal(parseSeekInput('+'), null);
    assert.equal(parseSeekInput(''), null);
    assert.equal(parseSeekInput('1:2:3:4'), null);
  });
});
