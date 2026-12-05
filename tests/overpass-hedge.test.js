'use strict';
/**
 * Overpass servers are often slow. If the preferred server has not answered within 2 seconds, the
 * other one is asked too and the first good answer wins. A failure asks the other server at once.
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
const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

const MAIN = 'overpass-api.de';
const MIRROR = 'overpass.openstreetmap.fr';

function loadPage() {
  const calls = [];      // every Overpass request: { host, resolve, reject }
  const held = [];       // timers the test fires by hand (the 2 second hedge)
  const dom = new JSDOM(html, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition() {} };
      const realSetTimeout = w.setTimeout.bind(w);
      w.setTimeout = (fn, ms, ...args) => {
        if (ms === 2000) {
          held.push({ fn, ms });
          return 0;
        }
        return realSetTimeout(fn, 0, ...args);
      };
      w.fetch = (url) => {
        const host = new URL(String(url)).host;
        return new Promise((resolve, reject) => {
          calls.push({ host, resolve, reject });
        });
      };
    },
  });
  openWindows.push(dom.window);
  return { w: dom.window, calls, held };
}

const good = (tag) => ({ ok: true, status: 200, json: async () => ({ elements: [{ tag }] }) });
const bad = { ok: false, status: 502, json: async () => { throw new Error('not json'); } };
const hosts = (calls) => calls.map((c) => c.host);

test('only the main server is asked at first', async () => {
  const { w, calls } = loadPage();
  w.overpassPost('q');
  await tick();
  assert.deepEqual(hosts(calls), [MAIN]);
});

test('if the main server has not answered in 2 seconds, the backup is asked too', async () => {
  const { w, calls, held } = loadPage();
  w.overpassPost('q');
  await tick();
  assert.equal(held.length, 1, 'a 2 second hedge timer should be set');
  held[0].fn();
  await tick();
  assert.deepEqual(hosts(calls), [MAIN, MIRROR]);
});

test('the first good answer wins, even from the backup, and the slow one is ignored', async () => {
  const { w, calls, held } = loadPage();
  const result = w.overpassPost('q');
  await tick();
  held[0].fn();
  await tick();
  calls[1].resolve(good('mirror'));
  const data = await result;
  assert.equal(data.elements[0].tag, 'mirror');
  calls[0].resolve(good('main'));   // late, ignored
  await tick();
});

test('a quick answer from the main server means the backup is never asked', async () => {
  const { w, calls, held } = loadPage();
  const result = w.overpassPost('q');
  await tick();
  calls[0].resolve(good('main'));
  const data = await result;
  assert.equal(data.elements[0].tag, 'main');
  held.forEach((t) => t.fn());      // the hedge timer fires late: nothing happens
  await tick();
  assert.deepEqual(hosts(calls), [MAIN]);
});

test('an error from the main server asks the backup at once, without waiting 2 seconds', async () => {
  const { w, calls } = loadPage();
  const result = w.overpassPost('q');
  await tick();
  calls[0].resolve(bad);
  await tick();
  assert.deepEqual(hosts(calls), [MAIN, MIRROR]);
  calls[1].resolve(good('mirror'));
  assert.equal((await result).elements[0].tag, 'mirror');
});

test('a quick error from the backup does not cancel a slow main server', async () => {
  const { w, calls, held } = loadPage();
  const result = w.overpassPost('q');
  await tick();
  held[0].fn();
  await tick();
  calls[1].resolve(bad);
  await tick();
  calls[0].resolve(good('main'));
  assert.equal((await result).elements[0].tag, 'main');
});

test('once the backup has answered, later queries ask it first', async () => {
  const { w, calls, held } = loadPage();
  const first = w.overpassPost('q');
  await tick();
  held[0].fn();
  await tick();
  calls[1].resolve(good('mirror'));
  await first;
  const second = w.overpassPost('q2');
  await tick();
  assert.equal(calls[calls.length - 1].host, MIRROR);
  calls[calls.length - 1].resolve(good('mirror2'));
  await second;
});

test('when both servers keep failing, the query is retried and then reports failure', async () => {
  const { w, calls } = loadPage();
  const result = w.overpassPost('q');
  result.catch(() => {});
  for (let i = 0; i < 40 && calls.length < 6; i++) {
    await tick();
    calls.filter((c) => !c.done).forEach((c) => { c.done = true; c.resolve(bad); });
  }
  await assert.rejects(result);
  assert.equal(calls.length, 6, 'three attempts, each asking both servers');
});
