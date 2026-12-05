'use strict';
/**
 * Timing: how long the app takes to show coordinates, the city, the cross street, and the county,
 * kept per app version so a later tweak can be compared with an earlier one. Stored on the device
 * only, no coordinates in it. The module is <script id="timingScript">; the page tests run the
 * real page with a fake clock.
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
const script = (html.match(/<script id="timingScript">([\s\S]*?)<\/script>/) || [])[1];
const tick = () => new Promise((resolve) => setTimeout(resolve, 40));

function fakeStorage() {
  const data = {};
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}

function makeTiming(overrides = {}) {
  assert.ok(script, 'index.html must contain <script id="timingScript">');
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { runScripts: 'outside-only' });
  openWindows.push(dom.window);
  dom.window.eval(script);
  const clock = { t: 0 };
  const logs = [];
  const storage = overrides.storage || fakeStorage();
  const timing = dom.window.Timing.create({
    now: () => clock.t,
    storage,
    log: (line) => logs.push(line),
    version: 'v9.1',
    ...overrides.options,
  });
  return { timing, clock, logs, storage };
}

// ---- the module -----------------------------------------------------------------------

test('a lookup records the time of each step in milliseconds', () => {
  const { timing, clock } = makeTiming();
  clock.t = 1000;
  const run = timing.lookup();
  clock.t = 1400; run.mark('address');
  clock.t = 2200; run.mark('city');
  clock.t = 3000; run.mark('cross');
  clock.t = 3050; run.mark('county');
  run.end({ retries: 2 });
  const [entry] = timing.entries();
  assert.deepEqual(JSON.parse(JSON.stringify(entry)), {
    type: 'lookup', v: 'v9.1', at: entry.at, address: 400, city: 1200, exact: null, cross: 2000, county: 2050, retries: 2,
  });
});

test('the first mark of a step wins', () => {
  const { timing, clock } = makeTiming();
  const run = timing.lookup();
  clock.t = 500; run.mark('city');
  clock.t = 900; run.mark('city');
  run.end({});
  assert.equal(timing.entries()[0].city, 500);
});

test('a step that never finished is recorded as null', () => {
  const { timing, clock } = makeTiming();
  const run = timing.lookup();
  clock.t = 300; run.mark('address');
  run.end({});
  assert.equal(timing.entries()[0].cross, null);
  assert.equal(timing.entries()[0].city, null);
});

test('a cancelled lookup records nothing', () => {
  const { timing } = makeTiming();
  const run = timing.lookup();
  run.cancel();
  run.end({});
  assert.equal(timing.entries().length, 0);
});

test('a lookup ends once: a second end does not record again', () => {
  const { timing } = makeTiming();
  const run = timing.lookup();
  run.end({});
  run.end({});
  assert.equal(timing.entries().length, 1);
});

test('opening the app records the time to the first coordinates, once', () => {
  const { timing, clock } = makeTiming();
  clock.t = 800; timing.markOpen();
  clock.t = 5000; timing.markOpen();
  const opens = timing.entries().filter((e) => e.type === 'open');
  assert.equal(opens.length, 1);
  assert.equal(opens[0].coords, 800);
});

test('each finished lookup writes one log line with the version and the times', () => {
  const { timing, clock, logs } = makeTiming();
  const run = timing.lookup();
  clock.t = 1200; run.mark('city');
  run.end({ retries: 1 });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^\[timing\] v9\.1 /);
  assert.match(logs[0], /city=1200ms/);
  assert.match(logs[0], /retries=1/);
});

test('entries survive a reload and are capped at 60', () => {
  const store = fakeStorage();
  const first = makeTiming({ storage: store });
  for (let i = 0; i < 70; i++) first.timing.lookup().end({});
  assert.equal(first.timing.entries().length, 60);
  const second = makeTiming({ storage: store });
  assert.equal(second.timing.entries().length, 60);
});

test('storage that throws does not break timing', () => {
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  const { timing } = makeTiming({ storage: broken });
  const run = timing.lookup();
  run.end({});
  assert.equal(timing.entries().length, 1);
});

test('clear removes everything', () => {
  const { timing } = makeTiming();
  timing.lookup().end({});
  timing.clear();
  assert.equal(timing.entries().length, 0);
});

test('byVersion gives the median of each step per version, newest version first', () => {
  const { timing, clock } = makeTiming({ options: { version: 'v1.0' } });
  const lookup = (city, cross, county) => {
    clock.t = 0;
    const run = timing.lookup();
    clock.t = city; run.mark('city');
    clock.t = cross; run.mark('cross');
    clock.t = county; run.mark('county');
    run.end({});
  };
  lookup(4000, 6000, 6100);
  lookup(2000, 3000, 3100);
  lookup(9000, 9500, 9600);
  clock.t = 700; timing.markOpen();

  const groups = timing.byVersion();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].version, 'v1.0');
  assert.equal(groups[0].n, 3);
  assert.equal(groups[0].city, 4000);
  assert.equal(groups[0].cross, 6000);
  assert.equal(groups[0].county, 6100);
  assert.equal(groups[0].open, 700);
});

test('byVersion keeps versions apart and lists the most recently used first', () => {
  const store = fakeStorage();
  const old = makeTiming({ storage: store, options: { version: 'v1.28' } });
  old.timing.lookup().end({});
  const next = makeTiming({ storage: store, options: { version: 'v1.29' } });
  next.timing.lookup().end({});
  const groups = next.timing.byVersion();
  assert.deepEqual(Array.from(groups.map((g) => g.version)), ['v1.29', 'v1.28']);
});

test('the median of an even number of values is the mean of the middle two', () => {
  const { timing, clock } = makeTiming();
  for (const ms of [1000, 3000]) {
    clock.t = 0;
    const run = timing.lookup();
    clock.t = ms; run.mark('city');
    run.end({});
  }
  assert.equal(timing.byVersion()[0].city, 2000);
});

test('a step that finishes after the county is still recorded, within 30 seconds', () => {
  const { timing, clock, logs } = makeTiming();
  clock.t = 0;
  const run = timing.lookup();
  clock.t = 5000; run.mark('county');
  run.end({});
  assert.equal(timing.entries()[0].exact, null);
  clock.t = 9000; run.mark('exact');
  assert.equal(timing.entries()[0].exact, 9000);
  assert.ok(logs.some((l) => /late/.test(l) && /exact=9000ms/.test(l)));
});

test('a step that finishes more than 30 seconds later is ignored', () => {
  const { timing, clock } = makeTiming();
  clock.t = 0;
  const run = timing.lookup();
  run.end({});
  clock.t = 31000; run.mark('exact');
  assert.equal(timing.entries()[0].exact, null);
});

test('a late step is saved to storage', () => {
  const store = fakeStorage();
  const first = makeTiming({ storage: store });
  const run = first.timing.lookup();
  run.end({});
  first.clock.t = 4000; run.mark('cross');
  const second = makeTiming({ storage: store });
  assert.equal(second.timing.entries()[0].cross, 4000);
});

test('a late step never replaces one that already has a value', () => {
  const { timing, clock } = makeTiming();
  const run = timing.lookup();
  clock.t = 1000; run.mark('cross');
  run.end({});
  clock.t = 2000; run.mark('cross');
  assert.equal(timing.entries()[0].cross, 1000);
});

test('byVersion includes the median exact-city time', () => {
  const { timing, clock } = makeTiming();
  for (const ms of [2000, 4000, 9000]) {
    clock.t = 0;
    const run = timing.lookup();
    clock.t = ms; run.mark('exact');
    run.end({});
  }
  assert.equal(timing.byVersion()[0].exact, 4000);
});

// ---- the page -------------------------------------------------------------------------

const ok = (obj) => ({ ok: true, status: 200, json: async () => obj });
function defer() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function loadPage() {
  const clock = { t: 0 };
  const calls = { nominatim: [], cross: [], place: [] };
  const consoleLines = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('log', (line) => consoleLines.push(String(line)));
  const dom = new JSDOM(html, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole,
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition() {} };
      w.performance.now = () => clock.t;
      const realSetTimeout = w.setTimeout.bind(w);
      w.setTimeout = (fn, ms, ...args) => (ms === 5000 || ms === 2000 || ms >= 20000 ? 0 : realSetTimeout(fn, 0, ...args));
      w.fetch = (url, init) => {
        const u = String(url);
        if (u.includes('nominatim')) {
          if (u.includes('zoom=10')) return Promise.resolve(ok({ address: {} }));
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
  return { w, clock, calls, consoleLines, $: (id) => w.document.getElementById(id) };
}

const NOMINATIM = ok({ address: { road: 'Main Street', county: 'Blue Earth County', state: 'Minnesota' } });
const CROSS = ok({ elements: [{ tags: { highway: 'residential', name: 'Oak Avenue' } }, { tags: { highway: 'residential', name: 'Main Street' } }] });
const PLACE = ok({ elements: [{ lat: 44.0, lon: -94.0, tags: { name: 'Madison Lake', place: 'village' } }] });

async function runLookup(page) {
  const { w, clock, calls } = page;
  clock.t = 10000;
  const done = w.fetchNominatim(44.12345, -94.54321);
  await tick();
  clock.t = 10400; calls.nominatim[0].resolve(NOMINATIM); await tick();
  clock.t = 11200; calls.place[0].resolve(PLACE); await tick();
  clock.t = 12000; calls.cross[0].resolve(CROSS); await tick();
  await done;
}

test('page: a lookup stores its step times under the footer version', async () => {
  const page = loadPage();
  await runLookup(page);
  const stored = JSON.parse(page.w.localStorage.getItem('hsl.timing'));
  const entry = stored.find((e) => e.type === 'lookup');
  assert.ok(entry, 'no lookup entry stored');
  const footerVersion = (page.w.document.querySelector('footer').textContent.match(/v\d+\.\d+/) || [])[0];
  assert.equal(entry.v, footerVersion);
  assert.equal(entry.address, 400);
  assert.equal(entry.city, 1200);
  assert.equal(entry.cross, 2000);
  assert.ok(entry.county >= 2000 && entry.county <= 2100);
});

test('page: the city is faster than the cross street and county in this run', async () => {
  const page = loadPage();
  await runLookup(page);
  const entry = JSON.parse(page.w.localStorage.getItem('hsl.timing')).find((e) => e.type === 'lookup');
  assert.ok(entry.city < entry.cross && entry.cross <= entry.county);
});

test('page: a lookup writes a [timing] line to the console', async () => {
  const page = loadPage();
  await runLookup(page);
  assert.ok(page.consoleLines.some((l) => /^\[timing\] v\d+\.\d+ /.test(l)), 'no [timing] console line');
});

test('page: no coordinates are stored or logged', async () => {
  const page = loadPage();
  await runLookup(page);
  const stored = page.w.localStorage.getItem('hsl.timing');
  for (const secret of ['44.12345', '-94.54321', '44.1234', '94.5432']) {
    assert.ok(!stored.includes(secret), 'stored timing contains a coordinate');
    assert.ok(!page.consoleLines.join('\n').includes(secret), 'console timing contains a coordinate');
  }
});

test('page: the first position records the time to coordinates', () => {
  const { w, clock } = loadPage();
  clock.t = 900;
  w.onPosition({ coords: { latitude: 44.1, longitude: -94.0, accuracy: 5 } });
  const stored = JSON.parse(w.localStorage.getItem('hsl.timing'));
  const open = stored.find((e) => e.type === 'open');
  assert.ok(open);
  assert.equal(open.coords, 900);
});

test('page: a superseded lookup records nothing', async () => {
  const page = loadPage();
  const { w, clock, calls } = page;
  clock.t = 1000;
  w.fetchNominatim(44.1, -94.0);   // A
  await tick();
  clock.t = 1100;
  w.fetchNominatim(44.9, -93.0);   // B supersedes A
  await tick();
  clock.t = 1500; calls.nominatim[0].resolve(NOMINATIM); await tick();
  const stored = JSON.parse(w.localStorage.getItem('hsl.timing') || '[]');
  assert.equal(stored.filter((e) => e.type === 'lookup').length, 0, 'neither lookup has finished');
});

test('page: the settings screen has a timing card that summarises runs per version', async () => {
  const page = loadPage();
  assert.ok(page.$('timingList'), 'missing #timingList');
  assert.ok(page.$('settingsView').contains(page.$('timingList')));
  await runLookup(page);
  const text = page.$('timingList').textContent;
  assert.match(text, /v\d+\.\d+/);
  assert.match(text, /1\.2 s/);   // city
  assert.match(text, /2\.0 s/);   // cross street
});

test('page: the timing card says there is nothing yet when empty', () => {
  const page = loadPage();
  assert.match(page.$('timingList').textContent, /no .*yet|nothing/i);
});

test('page: clearing the timing card removes the data', async () => {
  const page = loadPage();
  await runLookup(page);
  page.$('timingClear').click();
  assert.ok(!page.w.localStorage.getItem('hsl.timing') || JSON.parse(page.w.localStorage.getItem('hsl.timing')).length === 0);
  assert.match(page.$('timingList').textContent, /no .*yet|nothing/i);
});
