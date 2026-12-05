'use strict';
/**
 * Each person enters their own contact email for the OpenStreetMap lookups (Nominatim asks every
 * application to identify itself). It is stored on the device only and sent only to Nominatim.
 * The module is <script id="contactEmailScript">; the page tests run the real page.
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
const script = (html.match(/<script id="contactEmailScript">([\s\S]*?)<\/script>/) || [])[1];

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}

function module_() {
  assert.ok(script, 'index.html must contain <script id="contactEmailScript">');
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { runScripts: 'outside-only' });
  openWindows.push(dom.window);
  dom.window.eval(script);
  return dom.window.ContactEmail;
}

// ---- the module -----------------------------------------------------------------------

test('a valid email is saved and returned', () => {
  const store = fakeStorage();
  const email = module_().create(store, '');
  assert.equal(email.set('me@example.org'), true);
  assert.equal(email.get(), 'me@example.org');
  assert.equal(email.effective(), 'me@example.org');
});

test('surrounding spaces are trimmed', () => {
  const email = module_().create(fakeStorage(), '');
  email.set('  me@example.org  ');
  assert.equal(email.get(), 'me@example.org');
});

test('an invalid email is rejected and nothing changes', () => {
  const store = fakeStorage();
  const email = module_().create(store, '');
  email.set('me@example.org');
  for (const bad of ['nope', 'a@b', 'a b@c.d', '@x.org', 'me@', 'me@example.org, other@example.org']) {
    assert.equal(email.set(bad), false, bad);
  }
  assert.equal(email.get(), 'me@example.org');
});

test('an empty value clears the saved email', () => {
  const email = module_().create(fakeStorage(), '');
  email.set('me@example.org');
  assert.equal(email.set(''), true);
  assert.equal(email.get(), '');
});

test('with nothing saved, a real fallback (the website build) is used', () => {
  const email = module_().create(fakeStorage(), 'site@example.org');
  assert.equal(email.get(), '');
  assert.equal(email.effective(), 'site@example.org');
});

test('the placeholder fallback is never used', () => {
  const email = module_().create(fakeStorage(), 'YOUR_EMAIL_HERE');
  assert.equal(email.effective(), '');
});

test('a saved email wins over the fallback', () => {
  const email = module_().create(fakeStorage(), 'site@example.org');
  email.set('me@example.org');
  assert.equal(email.effective(), 'me@example.org');
});

test('storage that throws does not break it', () => {
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  const email = module_().create(broken, '');
  assert.equal(email.get(), '');
  assert.equal(email.set('me@example.org'), true);
  assert.equal(email.effective(), 'me@example.org');
});

// ---- the page -------------------------------------------------------------------------

function loadPage({ stored, pageHtml = html } = {}) {
  const urls = [];
  const dom = new JSDOM(pageHtml, {
    url: 'https://tracker.test/',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.navigator.geolocation = { getCurrentPosition() {} };
      if (stored !== undefined) w.localStorage.setItem('hsl.contactEmail', stored);
      w.fetch = async (url) => {
        urls.push(String(url));
        const json = (obj) => ({ ok: true, status: 200, json: async () => obj });
        if (String(url).includes('nominatim')) return json({ address: { road: 'Main Street', county: 'Blue Earth County', state: 'Minnesota' } });
        return json({ elements: [] });
      };
    },
  });
  openWindows.push(dom.window);
  const w = dom.window;
  const $ = (id) => w.document.getElementById(id);
  const nominatim = () => urls.filter((u) => u.includes('nominatim'));
  return { w, $, urls, nominatim };
}

const typeEmail = (w, value) => {
  const input = w.document.getElementById('contactEmail');
  input.value = value;
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
};

test('page: the settings screen has an email field', () => {
  const { $ } = loadPage();
  assert.ok($('contactEmail'), 'missing #contactEmail');
  assert.ok($('settingsView').contains($('contactEmail')));
  assert.equal($('contactEmail').type, 'email');
});

test('page: a saved email fills the field', () => {
  const { $ } = loadPage({ stored: 'me@example.org' });
  assert.equal($('contactEmail').value, 'me@example.org');
});

test('page: lookups send the saved email', async () => {
  const { w, nominatim } = loadPage({ stored: 'me@example.org' });
  await w.fetchNominatim(44.1, -94.0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const calls = nominatim();
  assert.ok(calls.length >= 2, 'expected the road lookup and the approximate town lookup');
  for (const url of calls) assert.match(url, /[?&]email=me%40example\.org(&|$)/);
});

test('page: with no email saved, no email and no placeholder is sent', async () => {
  const { w, urls, nominatim } = loadPage();
  await w.fetchNominatim(44.1, -94.0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (const url of nominatim()) assert.doesNotMatch(url, /[?&]email=/);
  assert.ok(!urls.some((u) => /YOUR_EMAIL_HERE/.test(decodeURIComponent(u))));
});

test('page: typing a valid email saves it, says so, and the next lookup uses it', async () => {
  const { w, $, nominatim } = loadPage();
  typeEmail(w, 'new@example.org');
  assert.equal(w.localStorage.getItem('hsl.contactEmail'), 'new@example.org');
  assert.match($('contactEmailMsg').textContent, /saved/i);
  await w.fetchNominatim(44.1, -94.0);
  assert.match(nominatim()[0], /email=new%40example\.org/);
});

test('page: an invalid email is not saved and the message explains', () => {
  const { w, $ } = loadPage({ stored: 'me@example.org' });
  typeEmail(w, 'not an email');
  assert.equal(w.localStorage.getItem('hsl.contactEmail'), 'me@example.org');
  assert.match($('contactEmailMsg').textContent, /valid/i);
});

test('page: clearing the field removes the saved email', () => {
  const { w } = loadPage({ stored: 'me@example.org' });
  typeEmail(w, '');
  assert.equal(w.localStorage.getItem('hsl.contactEmail') || '', '');
});

test('page: the field explains where the email goes', () => {
  const { $ } = loadPage();
  const text = $('settingsView').textContent;
  assert.match(text, /OpenStreetMap|Nominatim/i);
  assert.match(text, /only on this (device|phone)|stored on this (device|phone)/i);
});

// ---- the website deploy ---------------------------------------------------------------

// deploy.yml runs: sed -i "s/YOUR_EMAIL_HERE/<secret>/" index.html (first match on every line).
function deployed(email) {
  return html.split('\n').map((line) => line.replace('YOUR_EMAIL_HERE', email)).join('\n');
}

test('deploy: the website build still sends the site email after the placeholder is replaced', async () => {
  const { w, nominatim } = loadPage({ pageHtml: deployed('site@example.org') });
  await w.fetchNominatim(44.1, -94.0);
  assert.match(nominatim()[0], /[?&]email=site%40example\.org(&|$)/);
});

test('deploy: a saved email still wins on the deployed website', async () => {
  const { w, nominatim } = loadPage({ pageHtml: deployed('site@example.org'), stored: 'me@example.org' });
  await w.fetchNominatim(44.1, -94.0);
  assert.match(nominatim()[0], /email=me%40example\.org/);
});

test('deploy: the placeholder text appears on exactly one line of the page', () => {
  const lines = html.split('\n').filter((line) => line.includes('YOUR_EMAIL_HERE'));
  assert.equal(lines.length, 1);
});
