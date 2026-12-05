'use strict';
/**
 * Roads are shown by their route number when they have one (CR 90, MN 22, US 169, I 35), not
 * by the local street name (Stadium Lane). The rule is <script id="roadNameScript">; the last
 * tests run the whole page with fake network answers.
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
const script = (html.match(/<script id="roadNameScript">([\s\S]*?)<\/script>/) || [])[1];

function rule() {
  assert.ok(script, 'index.html must contain <script id="roadNameScript">');
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { runScripts: 'outside-only' });
  openWindows.push(dom.window);
  dom.window.eval(script);
  return dom.window.RoadName;
}

// ---- the rule ---------------------------------------------------------------------------

test('a county road shows its number, not the street name', () => {
  assert.equal(rule().label({ name: 'Stadium Lane', ref: 'CR 90', highway: 'secondary' }), 'CR 90');
});

test('a state highway shows its number', () => {
  assert.equal(rule().label({ name: 'Victory Drive', ref: 'MN 22', highway: 'primary' }), 'MN 22');
});

test('a US highway shows its number', () => {
  assert.equal(rule().label({ name: 'Broadway Avenue', ref: 'US 169', highway: 'trunk' }), 'US 169');
});

test('an interstate shows its number instead of a long honorary name', () => {
  assert.equal(
    rule().label({ name: 'Blue Star Memorial Highway/34th Infantry (Red Bull) Division Highway', ref: 'I 35', highway: 'motorway' }),
    'I 35'
  );
});

test('a county state-aid highway shows its number', () => {
  assert.equal(rule().label({ name: 'Main Street', ref: 'CSAH 8' }), 'CSAH 8');
});

test('roads that carry two routes show both', () => {
  assert.equal(rule().label({ name: 'Main Street', ref: 'US 14;MN 22' }), 'US 14 / MN 22');
});

test('an ordinary street keeps its name', () => {
  assert.equal(rule().label({ name: 'Maple Street', highway: 'residential' }), 'Maple Street');
});

test('a reference that is not a route number is ignored', () => {
  assert.equal(rule().label({ name: 'Maple Street', ref: '12' }), 'Maple Street');
  assert.equal(rule().label({ name: 'Maple Street', ref: 'north loop' }), 'Maple Street');
});

test('a road with only a route number is shown by it', () => {
  assert.equal(rule().label({ ref: 'CR 12' }), 'CR 12');
});

test('a road with only a name, or nothing, is handled', () => {
  assert.equal(rule().label({ name: 'Elm Court' }), 'Elm Court');
  assert.equal(rule().label({}), '');
  assert.equal(rule().label(null), '');
  assert.equal(rule().label(undefined), '');
});

test('spacing and hyphens in a route number are tidied', () => {
  assert.equal(rule().label({ name: 'X', ref: 'CR-90' }), 'CR 90');
  assert.equal(rule().label({ name: 'X', ref: 'MN  22' }), 'MN 22');
  assert.equal(rule().label({ name: 'X', ref: 'US169' }), 'US 169');
});

test('a route letter suffix is kept', () => {
  assert.equal(rule().label({ name: 'X', ref: 'US 14A' }), 'US 14A');
});

// ---- the whole page ----------------------------------------------------------------------

/** Runs the real page with fake Nominatim and Overpass answers and returns the intersection text. */
async function runPage({ nominatim, ways, nearest = [] }) {
  const vc = new VirtualConsole();
  const dom = new JSDOM(html, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole: vc,
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition() {} };
      w.fetch = async (url, init) => {
        const body = init && init.body ? decodeURIComponent(String(init.body)) : '';
        const json = (obj) => ({ ok: true, json: async () => obj });
        if (String(url).includes('nominatim')) return json(nominatim);
        if (body.includes('way(around')) return json({ elements: ways.map((tags) => ({ tags })) });
        return json({ elements: nearest });
      };
    },
  });
  openWindows.push(dom.window);
  await dom.window.fetchNominatim(44.1, -94.0);
  return dom.window.document.getElementById('intersection').textContent;
}

test('page: both roads are shown by route number', async () => {
  const text = await runPage({
    nominatim: { address: { road: 'Stadium Lane', county: 'Pine County', state: 'Minnesota' } },
    ways: [
      { highway: 'secondary', name: 'Stadium Lane', ref: 'CR 90' },
      { highway: 'primary', name: 'Victory Drive', ref: 'MN 22' },
      { highway: 'residential', name: 'Oak Street' },
    ],
  });
  assert.equal(text, 'CR 90 & MN 22');
});

test('page: a plain street keeps its name and the cross street uses its number', async () => {
  const text = await runPage({
    nominatim: { address: { road: 'Maple Street' } },
    ways: [
      { highway: 'residential', name: 'Maple Street' },
      { highway: 'primary', name: 'Victory Drive', ref: 'MN 22' },
    ],
  });
  assert.equal(text, 'Maple Street & MN 22');
});

test('page: the same road is not shown as its own cross street', async () => {
  const text = await runPage({
    nominatim: { address: { road: 'Stadium Lane' } },
    ways: [
      { highway: 'secondary', name: 'Stadium Lane', ref: 'CR 90' },
      { highway: 'secondary', name: 'Stadium Lane', ref: 'CR 90' },
      { highway: 'residential', name: 'Pine Court' },
    ],
  });
  assert.equal(text, 'CR 90 & Pine Court');
});

test('page: when no cross street is found, the main road still shows its number', async () => {
  const text = await runPage({
    nominatim: { address: { road: 'Stadium Lane' } },
    ways: [{ highway: 'secondary', name: 'Stadium Lane', ref: 'CR 90' }],
  });
  assert.equal(text, 'CR 90 (no cross street found)');
});

test('page: the road number from Nominatim is used if Overpass has no matching way', async () => {
  const text = await runPage({
    nominatim: { category: 'highway', address: { road: 'Stadium Lane' }, extratags: { ref: 'CR 90' } },
    ways: [{ highway: 'primary', name: 'Victory Drive', ref: 'MN 22' }],
  });
  assert.equal(text, 'CR 90 & MN 22');
});
