'use strict';
/**
 * The big broadcast button lives in a bar at the bottom of the main screen; the top of the
 * screen only shows an indicator (BROADCASTING / OFF) plus the status details.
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

function doc() {
  const dom = new JSDOM(html);
  openWindows.push(dom.window);
  return dom.window.document;
}

/** The declarations inside the first rule whose selector is exactly `selector`. */
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp('(?:^|[\\s,}])' + escaped + '\\s*\\{([^}]*)\\}'));
  return match ? match[1] : '';
}

test('the broadcast button is not in the top panel', () => {
  const d = doc();
  assert.equal(d.getElementById('trackerPanel').contains(d.getElementById('tpToggle')), false);
});

test('the broadcast button is in a bar that is the last thing in the main screen', () => {
  const d = doc();
  const bar = d.getElementById('tpBar');
  assert.ok(bar, 'missing #tpBar');
  assert.ok(bar.contains(d.getElementById('tpToggle')));
  const main = d.getElementById('mainView');
  assert.equal(bar.parentElement, main);
  assert.equal(main.lastElementChild, bar);
});

test('the top panel stays at the top and still carries the BROADCASTING / OFF indicator', () => {
  const d = doc();
  const panel = d.getElementById('trackerPanel');
  assert.ok(panel.contains(d.getElementById('tpSummary')));
  assert.ok(panel.compareDocumentPosition(d.getElementById('intersection')) & 4, 'panel comes before the location cards');
  assert.match(html, /'● BROADCASTING' : '○ OFF'/);
});

test('the bar and the panel are both hidden until the native app reveals them', () => {
  const d = doc();
  assert.equal(d.getElementById('tpBar').hidden, true);
  assert.equal(d.getElementById('trackerPanel').hidden, true);
});

test('the bar sticks to the bottom of the screen and clears the phone gesture area', () => {
  const css = rule('.tp-bar');
  assert.match(css, /position:\s*sticky/);
  assert.match(css, /bottom:\s*0/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /background:/, 'the bar needs its own background so content does not show through');
});

test('the bar spans every column in the landscape layout', () => {
  assert.match(html, /main > #tpBar[^{]*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
});

test('the bar has a dark-mode background', () => {
  assert.match(html, /html\[data-theme="dark"\] \.tp-bar\s*\{[^}]*background:/);
});

test('the button keeps its id and its starting text', () => {
  const button = doc().getElementById('tpToggle');
  assert.equal(button.tagName, 'BUTTON');
  assert.match(button.textContent, /BROADCAST OFF/);
});
