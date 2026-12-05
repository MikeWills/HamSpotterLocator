'use strict';
/**
 * Layout checks for the location card: city, county and state each on their own row, all the
 * same size (the county matters for HF nets and county-based awards).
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

/** The declarations inside the first rule for a plain class selector such as ".loc-line". */
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp('(?:^|\\s)' + escaped + '\\s*\\{([^}]*)\\}'));
  return match ? match[1] : '';
}

function fontPx(selector) {
  const size = (rule(selector).match(/font-size:\s*(\d+)px/) || [])[1];
  return size ? Number(size) : 0;
}

function page() {
  const dom = new JSDOM(html);
  openWindows.push(dom.window);
  return dom.window.document;
}

test('city, county and state are separate rows in that order', () => {
  const doc = page();
  const city = doc.getElementById('city');
  const county = doc.getElementById('county');
  const state = doc.getElementById('state');
  assert.ok(city && county && state, 'missing #city, #county or #state');
  assert.ok(city.compareDocumentPosition(county) & 4, 'county follows the city');
  assert.ok(county.compareDocumentPosition(state) & 4, 'state follows the county');
  assert.equal(city.parentElement, county.parentElement);
  assert.equal(county.parentElement, state.parentElement);
});

test('city, county and state share one class and one size', () => {
  const doc = page();
  for (const id of ['city', 'county', 'state']) {
    assert.ok(doc.getElementById(id).classList.contains('loc-line'), id + ' should use .loc-line');
  }
  assert.ok(fontPx('.loc-line') >= 24, 'the rows should be large (at least 24px)');
  assert.match(rule('.loc-line'), /font-weight:\s*(700|800)/);
});

test('the distance line stays below the state and is smaller', () => {
  const doc = page();
  assert.ok(doc.getElementById('state').compareDocumentPosition(doc.getElementById('cityDist')) & 4);
  assert.ok(doc.getElementById('cityDist').style.fontSize === '15px' || fontPx('.loc-dist') > 0);
});

test('the rows have a dark-mode colour', () => {
  assert.ok(/html\[data-theme="dark"\][^{]*\.loc-line/.test(html));
});

test('a lookup fills the three rows: Mankato / Blue Earth County / Minnesota', async () => {
  const dom = new JSDOM(html, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition() {} };
      w.fetch = async (url, init) => {
        const json = (obj) => ({ ok: true, status: 200, json: async () => obj });
        if (String(url).includes('nominatim')) {
          return json({ address: { road: 'Main Street', county: 'Blue Earth County', state: 'Minnesota' } });
        }
        const body = init && init.body ? decodeURIComponent(String(init.body)) : '';
        if (body.includes('way(around')) return json({ elements: [{ tags: { highway: 'residential', name: 'Main Street' } }] });
        return json({ elements: [{ lat: 44.16, lon: -94.0, tags: { name: 'Mankato', place: 'city' } }] });
      };
    },
  });
  openWindows.push(dom.window);
  await dom.window.fetchNominatim(44.16, -94.0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const text = (id) => dom.window.document.getElementById(id).textContent;
  assert.equal(text('city'), 'Mankato');
  assert.equal(text('county'), 'Blue Earth County');
  assert.equal(text('state'), 'Minnesota');
});

test('a missing county or state shows nothing odd', async () => {
  const dom = new JSDOM(html, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition() {} };
      w.fetch = async (url) => ({
        ok: true,
        status: 200,
        json: async () => (String(url).includes('nominatim') ? { address: { road: 'Main Street' } } : { elements: [] }),
      });
    },
  });
  openWindows.push(dom.window);
  await dom.window.fetchNominatim(44.16, -94.0);
  const text = (id) => dom.window.document.getElementById(id).textContent.trim();
  assert.ok(!/undefined|null/.test(text('county') + text('state')));
});
