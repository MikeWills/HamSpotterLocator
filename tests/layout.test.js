'use strict';
/** Layout checks for the location cards (the county matters for HF nets and awards). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

/** The declarations inside the first rule for a plain class selector such as ".county-line". */
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp('(?:^|\\s)' + escaped + '\\s*\\{([^}]*)\\}'));
  return match ? match[1] : '';
}

function fontPx(selector) {
  const size = (rule(selector).match(/font-size:\s*(\d+)px/) || [])[1];
  return size ? Number(size) : 0;
}

test('the county line is large and bold, at least as big as the city line', () => {
  const dom = new JSDOM(html);
  const county = dom.window.document.getElementById('county');
  dom.window.close();
  assert.ok(county.classList.contains('county-line'));
  assert.ok(fontPx('.county-line') >= 26, 'county font should be at least 26px');
  assert.ok(fontPx('.county-line') >= fontPx('.card-value-lg'));
  assert.match(rule('.county-line'), /font-weight:\s*(700|800)/);
});

test('the county is shown above the city', () => {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const order = doc.getElementById('county').compareDocumentPosition(doc.getElementById('city'));
  dom.window.close();
  assert.ok(order & 4, 'county must come before the city in the card'); // 4 = city follows county
});

test('the county line has a dark-mode colour', () => {
  assert.ok(/html\[data-theme="dark"\][^{]*\.county-line/.test(html));
});
