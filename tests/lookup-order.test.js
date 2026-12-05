'use strict';
/**
 * Issue #4: details fill in as fast as possible and in the order the spotter needs them:
 * 1. city with distance and direction (read to the NWS), 2. cross streets, 3. county and state.
 * These run the real page with network answers released one at a time.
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
const tick = () => new Promise((resolve) => setTimeout(resolve, 40));

function defer() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

const ok = (obj) => ({ ok: true, status: 200, json: async () => obj });

function loadPage() {
  const calls = { nominatim: [], cross: [], place: [] };
  const timerLog = [];
  const held = [];       // long timers and the county wait, run by the test
  const geo = [];
  const dom = new JSDOM(html, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition(success, error, options) { geo.push(options); } };
      const realSetTimeout = w.setTimeout.bind(w);
      w.setTimeout = (fn, ms, ...args) => {
        timerLog.push({ ms });
        if (ms === 5000 || ms >= 20000) {
          held.push({ fn, ms });
          return 0;
        }
        return realSetTimeout(fn, 0, ...args);
      };
      w.fetch = (url, init) => {
        const u = String(url);
        if (u.includes('nominatim')) {
          if (u.includes('zoom=10')) return Promise.resolve(ok({ address: { town: 'Nicollet' } }));
          const d = defer();
          calls.nominatim.push(d);
          return d.promise;
        }
        const body = init && init.body ? decodeURIComponent(String(init.body)) : '';
        const d = defer();
        (body.includes('way(around') ? calls.cross : calls.place).push(d);
        return d.promise;
      };
    },
  });
  openWindows.push(dom.window);
  const w = dom.window;
  const text = (id) => w.document.getElementById(id).textContent.trim();
  return { w, calls, timerLog, held, geo, text };
}

const NOMINATIM = ok({ address: { road: 'Main Street', county: 'Blue Earth County', state: 'Minnesota' } });
const CROSS = ok({ elements: [{ tags: { highway: 'residential', name: 'Oak Avenue' } }, { tags: { highway: 'residential', name: 'Main Street' } }] });
const PLACE = ok({ elements: [{ lat: 44.0, lon: -94.0, tags: { name: 'Madison Lake', place: 'village' } }] });

test('the city lookup starts at once, without waiting for the address lookup', async () => {
  const { w, calls } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  assert.equal(calls.nominatim.length, 1);
  assert.equal(calls.place.length, 1, 'the place lookup should already be running');
});

test('the city and its distance and direction appear first', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.place[0].resolve(PLACE);
  await tick();
  assert.equal(text('city'), 'Madison Lake');
  assert.match(text('cityDist'), /mi [NSEW]+ of Madison Lake/);
  assert.doesNotMatch(text('intersection'), /&/);
  assert.notEqual(text('county'), 'Blue Earth County');
});

test('cross streets come next, and county and state wait for them', async () => {
  const { w, calls, text } = loadPage();
  const done = w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.place[0].resolve(PLACE);
  calls.nominatim[0].resolve(NOMINATIM);
  await tick();
  assert.equal(calls.cross.length, 1);
  assert.notEqual(text('county'), 'Blue Earth County', 'county must wait for the cross street');
  calls.cross[0].resolve(CROSS);
  await done;
  assert.match(text('intersection'), /Main Street & Oak Avenue/);
  assert.equal(text('county'), 'Blue Earth County');
  assert.equal(text('state'), 'Minnesota');
});

test('county and state still appear after a short wait when Overpass never answers', async () => {
  const { w, calls, held, text } = loadPage();
  const done = w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.nominatim[0].resolve(NOMINATIM);
  await tick();
  assert.notEqual(text('county'), 'Blue Earth County');
  const wait = held.find((t) => t.ms === 5000);
  assert.ok(wait, 'a 5 second wait should be scheduled');
  wait.fn();
  await done;
  assert.equal(text('county'), 'Blue Earth County');
  assert.equal(text('state'), 'Minnesota');
});

test('an older lookup that finishes late does not overwrite a newer one', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);    // A
  await tick();
  w.fetchNominatim(44.9, -93.0);    // B
  await tick();
  assert.equal(calls.place.length, 2);
  calls.place[1].resolve(ok({ elements: [{ lat: 44.9, lon: -93.0, tags: { name: 'Beta', place: 'town' } }] }));
  await tick();
  calls.place[0].resolve(ok({ elements: [{ lat: 44.1, lon: -94.0, tags: { name: 'Alpha', place: 'town' } }] }));
  await tick();
  assert.equal(text('city'), 'Beta');
});

test('when the address lookup fails the error shows and the city still arrives', async () => {
  const { w, calls, text } = loadPage();
  const done = w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.nominatim[0].resolve({ ok: false, status: 503, json: async () => ({}) });
  await done;
  assert.match(text('intersection'), /Lookup failed/);
  calls.place[0].resolve(PLACE);
  await tick();
  assert.equal(text('city'), 'Madison Lake');
});

test('the first position on opening accepts a recent fix instead of waiting for a new one', () => {
  const { geo } = loadPage();
  assert.ok(geo.length >= 1);
  assert.ok(geo[0].maximumAge > 0 && geo[0].maximumAge <= 120000, 'first request should accept a fix up to two minutes old');
});

test('a manual refresh still asks for a fresh fix', () => {
  const { w, geo } = loadPage();
  w.refreshNow();
  assert.equal(geo[geo.length - 1].maximumAge, 0);
});

test('the first lookup is not delayed by the one second pause', () => {
  const { w, timerLog } = loadPage();
  timerLog.length = 0;
  w.onPosition({ coords: { latitude: 44.1, longitude: -94.0, accuracy: 5 } });
  assert.ok(!timerLog.some((t) => t.ms === 1000), 'no 1000 ms delay before the first lookup');
});
