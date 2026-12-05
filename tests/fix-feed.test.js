'use strict';
/**
 * While broadcasting, the native service owns the GPS and the page shows its latest fix.
 * FixFeed decides, for each fix, whether to just show the coordinates or also do the
 * (slower, rate-limited) road / county / city lookups. It is <script id="fixFeedScript">.
 */
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const openWindows = [];
afterEach(() => {
  while (openWindows.length) openWindows.pop().close();
});

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = (html.match(/<script id="fixFeedScript">([\s\S]*?)<\/script>/) || [])[1];

const START = { latitude: 44.0, longitude: -94.0, accuracy: 8, timestamp: 1000 };
// About 0.0045 degrees of latitude is roughly 500 m.
const moved = (fix, dLat, ts) => ({ ...fix, latitude: fix.latitude + dLat, timestamp: ts });

function load({ intervalMs = 5 * 60 * 1000 } = {}) {
  assert.ok(script, 'index.html must contain <script id="fixFeedScript">');
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { runScripts: 'outside-only' });
  const w = dom.window;
  openWindows.push(w);
  w.eval(script);
  const state = { now: 10_000_000, shown: [], looked: [] };
  const feed = w.FixFeed.create({
    show: (pos) => state.shown.push(JSON.parse(JSON.stringify(pos))),
    lookup: (pos) => state.looked.push(JSON.parse(JSON.stringify(pos))),
    intervalMs: () => intervalMs,
    now: () => state.now,
  });
  return { feed, state };
}

test('the first fix shows the coordinates and does the lookups', () => {
  const { feed, state } = load();
  feed.handle(START);
  assert.equal(state.looked.length, 1);
  assert.equal(state.shown.length, 0);
});

test('the position handed on has the shape the page expects', () => {
  const { feed, state } = load();
  feed.handle(START);
  assert.deepEqual(state.looked[0].coords, { latitude: 44.0, longitude: -94.0, accuracy: 8 });
});

test('a small move soon after only updates the coordinates', () => {
  const { feed, state } = load();
  feed.handle(START);
  state.now += 10_000;
  feed.handle(moved(START, 0.0001, 2000));
  assert.equal(state.looked.length, 1);
  assert.equal(state.shown.length, 1);
});

test('moving a few hundred metres, after the minimum gap, does the lookups again', () => {
  const { feed, state } = load();
  feed.handle(START);
  state.now += 40_000;
  feed.handle(moved(START, 0.0045, 2000));
  assert.equal(state.looked.length, 2);
});

test('moving far but too soon only updates the coordinates (rate limit)', () => {
  const { feed, state } = load();
  feed.handle(START);
  state.now += 10_000;
  feed.handle(moved(START, 0.0045, 2000));
  assert.equal(state.looked.length, 1);
  assert.equal(state.shown.length, 1);
});

test('standing still for a full interval does the lookups again', () => {
  const { feed, state } = load({ intervalMs: 5 * 60 * 1000 });
  feed.handle(START);
  state.now += 5 * 60 * 1000 + 1000;
  feed.handle({ ...START, timestamp: 9000 });
  assert.equal(state.looked.length, 2);
});

test('the same fix twice is ignored', () => {
  const { feed, state } = load();
  feed.handle(START);
  feed.handle(START);
  assert.equal(state.looked.length + state.shown.length, 1);
});

test('the feed is active while fixes arrive and inactive after null', () => {
  const { feed } = load();
  assert.equal(feed.active(), false);
  feed.handle(START);
  assert.equal(feed.active(), true);
  feed.handle(null);
  assert.equal(feed.active(), false);
});

test('after the feed stops, the next fix does the lookups straight away', () => {
  const { feed, state } = load();
  feed.handle(START);
  feed.handle(null);
  state.now += 1000;
  feed.handle({ ...START, timestamp: 5000 });
  assert.equal(state.looked.length, 2);
});

test('an invalid fix is ignored', () => {
  const { feed, state } = load();
  feed.handle({ latitude: NaN, longitude: -94, accuracy: 5, timestamp: 1 });
  feed.handle({ latitude: 91, longitude: -94, accuracy: 5, timestamp: 2 });
  feed.handle({ latitude: 44, longitude: 181, accuracy: 5, timestamp: 3 });
  feed.handle({});
  assert.equal(state.looked.length + state.shown.length, 0);
  assert.equal(feed.active(), false);
});

test('a throwing display does not break the feed', () => {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { runScripts: 'outside-only' });
  openWindows.push(dom.window);
  dom.window.eval(script);
  let calls = 0;
  const feed = dom.window.FixFeed.create({
    show: () => { throw new Error('boom'); },
    lookup: () => { calls++; throw new Error('boom'); },
    intervalMs: () => 300000,
    now: () => 1,
  });
  feed.handle(START);
  feed.handle({ ...START, timestamp: 2 });
  assert.ok(calls >= 1);
});

test('the page uses the feed: its own GPS timer and resume refresh step aside', () => {
  assert.match(html, /FixFeed\.create\(/);
  assert.match(html, /fixFeed\.active\(\)/);
  assert.match(html, /function showFix\(/);
});
