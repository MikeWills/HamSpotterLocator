'use strict';
/**
 * The page has two screens: the main screen (location and a compact broadcast bar) and a
 * settings screen opened with a gear button. These tests cover what lives where and the
 * navigation between them. The navigation is the <script id="viewScript"> block in index.html.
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
const script = (html.match(/<script id="viewScript">([\s\S]*?)<\/script>/) || [])[1];

/** The whole page, with scripts off, then only the navigation script run. */
function load(url = 'https://tracker.test/') {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  const w = dom.window;
  openWindows.push(w);
  const doc = w.document;
  if (script) w.eval(script);
  const $ = (id) => doc.getElementById(id);
  return { w, doc, $, main: doc.querySelector('main') };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 600));

// ---- what lives where ------------------------------------------------------------------

test('there is a gear button in the header and a settings screen that starts hidden', () => {
  const { $, doc } = load();
  assert.ok($('settingsBtn'), 'missing #settingsBtn');
  assert.ok(doc.querySelector('header').contains($('settingsBtn')), 'gear belongs in the header');
  assert.ok($('settingsView'), 'missing #settingsView');
  assert.equal($('settingsView').hidden, true);
});

test('the settings screen is separate from the main screen', () => {
  const { $, main } = load();
  assert.equal(main.contains($('settingsView')), false);
});

test('the main screen keeps the broadcast bar and the location cards', () => {
  const { $, main } = load();
  for (const id of ['trackerPanel', 'tpToggle', 'tpStatus', 'tpSnStatus', 'tpError', 'county', 'intersection', 'gridSquare', 'lat', 'lon', 'refreshBtn', 'mapToggle']) {
    assert.ok(main.contains($(id)), id + ' should stay on the main screen');
  }
});

test('the main screen no longer has the settings controls', () => {
  const { $, main } = load();
  const moved = ['tpAprsOn', 'tpSnOn', 'tpKeepAwake', 'tpCallsign', 'tpPasscode', 'tpHost', 'tpPort', 'tpSymbolTable',
    'tpSymbolCode', 'tpComment', 'tpInterval', 'tpSave', 'tpSnUser', 'tpSnPass', 'tpSnLoginBtn', 'tpHelp', 'themeRow', 'intervalInput'];
  for (const id of moved) {
    assert.ok($(id), id + ' must still exist');
    assert.equal(main.contains($(id)), false, id + ' should not be on the main screen');
  }
});

test('the settings screen has all the settings controls', () => {
  const { $ } = load();
  const view = $('settingsView');
  for (const id of ['tpAprsOn', 'tpSnOn', 'tpKeepAwake', 'tpCallsign', 'tpPasscode', 'tpHost', 'tpPort', 'tpSymbolTable',
    'tpSymbolCode', 'tpComment', 'tpInterval', 'tpSave', 'tpSnUser', 'tpSnPass', 'tpSnLoginBtn', 'tpSnLogoutBtn', 'tpHelp',
    'themeRow', 'intervalInput', 'settingsBack']) {
    assert.ok(view.contains($(id)), id + ' should be on the settings screen');
  }
});

test('the broadcast settings are not shown on the plain website until the app panel starts', () => {
  const { $ } = load();
  assert.ok($('tpSettings'), 'missing #tpSettings');
  assert.equal($('tpSettings').hidden, true);
  assert.ok($('tpSettings').contains($('tpCallsign')));
  assert.equal($('tpSettings').contains($('themeRow')), false, 'theme works on the website too');
});

// ---- navigation ------------------------------------------------------------------------

test('tapping the gear shows settings and hides the main screen', () => {
  const { $, main, w } = load();
  $('settingsBtn').click();
  assert.equal($('settingsView').hidden, false);
  assert.equal(main.hidden, true);
  assert.equal(w.location.hash, '#settings');
});

test('the back button returns to the main screen', () => {
  const { $, main } = load();
  $('settingsBtn').click();
  $('settingsBack').click();
  assert.equal($('settingsView').hidden, true);
  assert.equal(main.hidden, false);
});

test('the device back action (history back) returns to the main screen', async () => {
  const { $, main, w } = load();
  $('settingsBtn').click();
  w.history.back();
  await tick();
  assert.equal($('settingsView').hidden, true);
  assert.equal(main.hidden, false);
});

test('opening settings, closing, and opening again works', async () => {
  const { $, main } = load();
  $('settingsBtn').click();
  $('settingsBack').click();
  await tick();
  $('settingsBtn').click();
  assert.equal($('settingsView').hidden, false);
  assert.equal(main.hidden, true);
});

test('loading the page at #settings opens settings', () => {
  const { $, main } = load('https://tracker.test/#settings');
  assert.equal($('settingsView').hidden, false);
  assert.equal(main.hidden, true);
});

test('the gear says what it is for screen readers', () => {
  const { $ } = load();
  assert.match($('settingsBtn').getAttribute('aria-label') || '', /settings/i);
});

test('the sticky header stays visible on both screens', () => {
  const { $, doc } = load();
  $('settingsBtn').click();
  assert.equal(doc.querySelector('header').hidden, false);
});
