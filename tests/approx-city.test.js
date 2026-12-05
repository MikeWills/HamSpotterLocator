'use strict';
/**
 * The address lookup is fast, so it also supplies an approximate city with distance and direction
 * ("6.9 mi N of Madison Lake (approximate)") while the slow Overpass lookup is still running.
 * The exact Overpass answer replaces it. Nominatim requests are kept at least a second apart.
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
  const clock = { t: 0 };
  const calls = { addr: [], approx: [], cross: [], place: [] };
  const timerLog = [];
  const held = [];
  const dom = new JSDOM(html, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition() {} };
      w.performance.now = () => clock.t;
      const realSetTimeout = w.setTimeout.bind(w);
      w.setTimeout = (fn, ms, ...args) => {
        timerLog.push({ ms });
        if (ms === 5000 || ms === 2000 || ms >= 20000) {
          held.push({ fn, ms });
          return 0;
        }
        return realSetTimeout(fn, 0, ...args);
      };
      w.fetch = (url, init) => {
        const u = String(url);
        const d = defer();
        if (u.includes('nominatim')) {
          (u.includes('zoom=10') ? calls.approx : calls.addr).push(d);
          return d.promise;
        }
        const body = init && init.body ? decodeURIComponent(String(init.body)) : '';
        (body.includes('way(around') ? calls.cross : calls.place).push(d);
        return d.promise;
      };
    },
  });
  openWindows.push(dom.window);
  const w = dom.window;
  const text = (id) => w.document.getElementById(id).textContent.trim();
  return { w, clock, calls, timerLog, held, text };
}

const TOWN = ok({ lat: '44.0', lon: '-94.0', address: { town: 'Madison Lake' } });
const ADDRESS = ok({ address: { road: 'Main Street', county: 'Blue Earth County', state: 'Minnesota' } });
const CROSS = ok({ elements: [{ tags: { highway: 'residential', name: 'Oak Avenue' } }] });
const exactPlace = (name, lat) => ok({ elements: [{ lat, lon: -94.0, tags: { name, place: 'town' } }] });

// The test position is 0.1 degrees of latitude north of the town: 6.9 miles, bearing N.

test('an approximate city with distance and direction shows before Overpass answers', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.approx[0].resolve(TOWN);
  await tick();
  assert.equal(text('city'), 'Madison Lake');
  assert.equal(text('cityDist'), '6.9 mi N of Madison Lake (approximate)');
});

test('the exact Overpass answer replaces the approximate one', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.approx[0].resolve(TOWN);
  await tick();
  calls.place[0].resolve(exactPlace('Lake Town', 44.05));
  await tick();
  assert.equal(text('city'), 'Lake Town');
  assert.equal(text('cityDist'), '3.5 mi N of Lake Town');
});

test('an exact answer that arrives first is not replaced by a late approximate one', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.place[0].resolve(exactPlace('Lake Town', 44.05));
  await tick();
  calls.approx[0].resolve(TOWN);
  await tick();
  assert.equal(text('city'), 'Lake Town');
  assert.doesNotMatch(text('cityDist'), /approximate/);
});

test('when Overpass finds nothing the approximate city stays', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.approx[0].resolve(TOWN);
  calls.place[0].resolve(ok({ elements: [] }));
  await tick();
  assert.equal(text('city'), 'Madison Lake');
  assert.match(text('cityDist'), /\(approximate\)/);
});

test('with no approximate town and nothing from Overpass the city says Unknown', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.approx[0].resolve(ok({ address: { county: 'Blue Earth County' } }));
  calls.place[0].resolve(ok({ elements: [] }));
  await tick();
  assert.equal(text('city'), 'Unknown');
});

test('an approximate town without a position keeps the old wording', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.approx[0].resolve(ok({ address: { town: 'Nicollet' } }));
  await tick();
  assert.equal(text('city'), 'Nicollet');
  assert.equal(text('cityDist'), 'Approximate: distance unavailable');
});

test('a late approximate answer from an older lookup does not overwrite a newer one', async () => {
  const { w, calls, text } = loadPage();
  w.fetchNominatim(44.1, -94.0);   // A
  await tick();
  w.fetchNominatim(44.9, -93.0);   // B
  await tick();
  calls.approx[1].resolve(ok({ lat: '44.9', lon: '-93.0', address: { town: 'Beta' } }));
  await tick();
  calls.approx[0].resolve(TOWN);
  await tick();
  assert.equal(text('city'), 'Beta');
});

test('county and state do not wait for the exact city once an approximate one is showing', async () => {
  const { w, calls, text } = loadPage();
  const done = w.fetchNominatim(44.1, -94.0);
  await tick();
  calls.approx[0].resolve(TOWN);
  await tick();
  calls.addr[0].resolve(ADDRESS);
  await tick();
  calls.cross[0].resolve(CROSS);
  await done;     // Overpass has not answered the place query
  assert.equal(text('county'), 'Blue Earth County');
  assert.equal(text('state'), 'Minnesota');
});

test('the two Nominatim requests are at least a second apart', async () => {
  const { w, timerLog } = loadPage();
  w.fetchNominatim(44.1, -94.0);
  await tick();
  assert.ok(timerLog.some((t) => t.ms > 900 && t.ms <= 1000), 'the second request should wait about a second');
});

test('the timing records the approximate city first and the exact one later', async () => {
  const { w, clock, calls } = loadPage();
  clock.t = 10000;
  const done = w.fetchNominatim(44.1, -94.0);
  await tick();
  clock.t = 10500; calls.approx[0].resolve(TOWN); await tick();
  clock.t = 10600; calls.addr[0].resolve(ADDRESS); await tick();
  clock.t = 11000; calls.cross[0].resolve(CROSS); await tick();
  await done;
  clock.t = 14000; calls.place[0].resolve(exactPlace('Lake Town', 44.05)); await tick();
  const entry = JSON.parse(w.localStorage.getItem('hsl.timing')).find((e) => e.type === 'lookup');
  assert.equal(entry.city, 500);
  assert.equal(entry.address, 600);
  assert.equal(entry.cross, 1000);
  assert.equal(entry.exact, 4000, 'the exact city arrived after the county: still recorded');
});
