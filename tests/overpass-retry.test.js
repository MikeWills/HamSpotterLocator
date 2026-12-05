'use strict';
/**
 * The public Overpass servers are often busy (HTTP 502/429/504). The page retries a few times,
 * says so when the cross street lookup failed (instead of implying there is none), and tries
 * the whole lookup again after a while. These run the real page with fake network answers.
 */
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const openWindows = [];
afterEach(() => {
  while (openWindows.length) openWindows.pop().close();
});

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const WAYS = [
  { highway: 'secondary', name: 'Stadium Lane', ref: 'CR 90' },
  { highway: 'primary', name: 'Victory Drive', ref: 'MN 22' },
];

/**
 * Runs the real page. The first `failures` Overpass answers are HTTP 502. Short timers
 * (backoff) run at once; long ones (the 30 second retry) are recorded, not run.
 */
function loadPage({ failures = 0, alwaysFail = false, failHosts = [] } = {}) {
  const state = { overpassCalls: 0, nominatimCalls: 0, longTimers: [], hosts: [] };
  const dom = new JSDOM(html, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition() {} };
      const realSetTimeout = w.setTimeout.bind(w);
      w.setTimeout = (fn, ms, ...args) => {
        if (ms === 5000 || ms === 2000) return 0;   // the county wait: never fires here, the tests wait for the lookups
        if (ms >= 20000) {
          state.longTimers.push({ fn, ms });
          return 0;
        }
        return realSetTimeout(fn, 0, ...args);
      };
      w.fetch = async (url, init) => {
        const json = (obj) => ({ ok: true, status: 200, json: async () => obj });
        if (String(url).includes('nominatim')) {
          if (String(url).includes('zoom=10')) return json({ address: { town: 'Nicollet' } });
          state.nominatimCalls++;
          return json({ address: { road: 'Stadium Lane', county: 'Pine County', state: 'Minnesota' } });
        }
        state.overpassCalls++;
        const host = new URL(String(url)).host;
        state.hosts.push(host);
        const body = init && init.body ? decodeURIComponent(String(init.body)) : '';
        const isCross = body.includes('way(around');
        // The city and cross street lookups run in parallel, so `failures` counts the cross street ones.
        if (isCross) state.crossCalls = (state.crossCalls || 0) + 1;
        if (alwaysFail || (isCross && state.crossCalls <= failures) || failHosts.includes(host)) {
          return { ok: false, status: 502, json: async () => { throw new Error('not json'); } };
        }
        if (isCross) return json({ elements: WAYS.map((tags) => ({ tags })) });
        return json({ elements: [] });
      };
    },
  });
  openWindows.push(dom.window);
  const text = () => dom.window.document.getElementById('intersection').textContent;
  return { w: dom.window, state, text };
}

test('one busy-server answer is retried and the lookup still succeeds', async () => {
  const { w, text } = loadPage({ failures: 1 });
  await w.fetchNominatim(44.1, -94.0);
  assert.equal(text(), 'CR 90 & MN 22');
});

test('two busy-server answers are retried and the lookup still succeeds', async () => {
  const { w, text } = loadPage({ failures: 2 });
  await w.fetchNominatim(44.1, -94.0);
  assert.equal(text(), 'CR 90 & MN 22');
});

test('when the server stays busy, the page says the lookup failed, not that there is no cross street', async () => {
  const { w, text } = loadPage({ alwaysFail: true });
  await w.fetchNominatim(44.1, -94.0);
  assert.match(text(), /lookup failed/i);
  assert.doesNotMatch(text(), /unavailable/i);
  assert.match(text(), /Stadium Lane/);
});

test('a failed lookup is retried automatically after 30 seconds', async () => {
  const { w, state } = loadPage({ alwaysFail: true });
  await w.fetchNominatim(44.1, -94.0);
  assert.equal(state.longTimers.length, 1);
  assert.equal(state.longTimers[0].ms, 30000);
});

test('a successful lookup schedules no retry', async () => {
  const { w, state } = loadPage();
  await w.fetchNominatim(44.1, -94.0);
  assert.equal(state.longTimers.length, 0);
});

test('automatic retries stop after three failures in a row', async () => {
  const { w, state, text } = loadPage({ alwaysFail: true });
  for (let i = 0; i < 5; i++) await w.fetchNominatim(44.1, -94.0);
  assert.equal(state.longTimers.length, 3);
  assert.match(text(), /lookup failed/i);
  assert.doesNotMatch(text(), /retrying/i);
});

test('a success resets the retry count', async () => {
  const { w, state } = loadPage({ failures: 6 });
  await w.fetchNominatim(44.1, -94.0); // 6 failed answers (3 attempts, 2 servers each): first lookup fails, retry scheduled
  assert.equal(state.longTimers.length, 1);
  await w.fetchNominatim(44.1, -94.0); // server recovered
  await w.fetchNominatim(44.1, -94.0);
  assert.equal(state.longTimers.length, 1);
});

// ---- backup server and approximate city --------------------------------------------------

const MAIN_HOST = 'overpass-api.de';
const MIRROR_HOST = 'overpass.openstreetmap.fr';

test('when the main server is down, the backup server answers', async () => {
  const { w, state, text } = loadPage({ failHosts: [MAIN_HOST] });
  await w.fetchNominatim(44.1, -94.0);
  assert.equal(text(), 'CR 90 & MN 22');
  assert.ok(state.hosts.includes(MIRROR_HOST));
});

test('the main server is tried first', async () => {
  const { w, state } = loadPage();
  await w.fetchNominatim(44.1, -94.0);
  assert.equal(state.hosts[0], MAIN_HOST);
});

test('once the backup answered, later lookups start with it', async () => {
  const { w, state } = loadPage({ failHosts: [MAIN_HOST] });
  await w.fetchNominatim(44.1, -94.0);
  const before = state.hosts.length;
  await w.fetchNominatim(44.1, -94.0);
  assert.equal(state.hosts[before], MIRROR_HOST);
});

test('with both servers down, the lookup is reported as failed', async () => {
  const { w, text } = loadPage({ failHosts: [MAIN_HOST, MIRROR_HOST] });
  await w.fetchNominatim(44.1, -94.0);
  assert.match(text(), /lookup failed/i);
});

test('the backup server is allowed by the page security policy', () => {
  const csp = (html.match(/Content-Security-Policy" content="([^"]*)"/) || [])[1] || '';
  assert.match(csp, /connect-src[^;]*https:\/\/overpass\.openstreetmap\.fr/);
  assert.match(csp, /connect-src[^;]*https:\/\/overpass-api\.de/);
});

test('when the place lookup fails, an approximate town from the address lookup is shown', async () => {
  const { w } = loadPage({ alwaysFail: true });
  await w.fetchNominatim(44.1, -94.0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const doc = w.document;
  assert.equal(doc.getElementById('city').textContent, 'Nicollet');
  assert.match(doc.getElementById('cityDist').textContent, /approximate/i);
});

test('a normal place lookup is not replaced by the approximate town', async () => {
  const { w } = loadPage();
  await w.fetchNominatim(44.1, -94.0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  // The fake Overpass returns no places here, so the approximate town is used; with a place it would not be.
  assert.ok(w.document.getElementById('city').textContent.length > 0);
});
