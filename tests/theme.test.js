'use strict';
/**
 * Tests for the light / dark / match-device theme choice.
 * The module is the <script id="themeScript"> block in index.html.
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
const script = (html.match(/<script id="themeScript">([\s\S]*?)<\/script>/) || [])[1];

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

/** A page with the three theme buttons and a controllable "device is dark" setting. */
function load({ deviceDark = false, storage = fakeStorage() } = {}) {
  assert.ok(script, 'index.html must contain <script id="themeScript">');
  const dom = new JSDOM(
    `<!DOCTYPE html><html><head><meta name="theme-color" content="#1565C0"></head><body>
       <div id="themeRow">
         <button data-theme-choice="light">Light</button>
         <button data-theme-choice="dark">Dark</button>
         <button data-theme-choice="auto">Match device</button>
       </div></body></html>`,
    { runScripts: 'outside-only' }
  );
  const w = dom.window;
  openWindows.push(w);
  const media = {
    matches: deviceDark,
    listeners: [],
    addEventListener(type, fn) { if (type === 'change') this.listeners.push(fn); },
    removeEventListener() {},
  };
  w.matchMedia = () => media;
  w.eval(script);
  media.listeners.length = 0; // drop the page's own auto-started instance; the test drives its own
  const theme = w.ThemeMode.create(w, w.document, storage);
  theme.apply();
  const root = w.document.documentElement;
  const flipDevice = (dark) => { media.matches = dark; media.listeners.forEach((fn) => fn({ matches: dark })); };
  return { w, theme, storage, root, media, flipDevice };
}

test('defaults to matching the device: light device gives the light theme', () => {
  const { theme, root } = load({ deviceDark: false });
  assert.equal(theme.get(), 'auto');
  assert.equal(root.getAttribute('data-theme'), 'light');
});

test('matching the device: dark device gives the dark theme', () => {
  const { root } = load({ deviceDark: true });
  assert.equal(root.getAttribute('data-theme'), 'dark');
});

test('choosing dark forces dark on a light device and is remembered', () => {
  const { theme, root, storage } = load({ deviceDark: false });
  theme.set('dark');
  assert.equal(root.getAttribute('data-theme'), 'dark');
  assert.equal(theme.get(), 'dark');
  assert.ok(Object.values(storage.data).includes('dark'));
});

test('choosing light forces light on a dark device', () => {
  const { theme, root } = load({ deviceDark: true });
  theme.set('light');
  assert.equal(root.getAttribute('data-theme'), 'light');
});

test('a remembered choice is used on the next load', () => {
  const first = load();
  first.theme.set('dark');
  const second = load({ storage: first.storage });
  assert.equal(second.theme.get(), 'dark');
  assert.equal(second.root.getAttribute('data-theme'), 'dark');
});

test('an unknown value is ignored', () => {
  const { theme, root } = load({ deviceDark: false });
  theme.set('purple');
  assert.equal(theme.get(), 'auto');
  assert.equal(root.getAttribute('data-theme'), 'light');
});

test('a garbage stored value falls back to matching the device', () => {
  const storage = fakeStorage();
  storage.setItem('hsl.themeMode', 'purple');
  const { theme } = load({ storage });
  assert.equal(theme.get(), 'auto');
});

test('in match-device mode, the page follows the device when it changes', () => {
  const { root, flipDevice } = load({ deviceDark: false });
  flipDevice(true);
  assert.equal(root.getAttribute('data-theme'), 'dark');
  flipDevice(false);
  assert.equal(root.getAttribute('data-theme'), 'light');
});

test('a forced choice ignores device changes', () => {
  const { theme, root, flipDevice } = load({ deviceDark: false });
  theme.set('light');
  flipDevice(true);
  assert.equal(root.getAttribute('data-theme'), 'light');
});

test('clicking a button changes the theme and marks it pressed', () => {
  const { w, root } = load({ deviceDark: false });
  const buttons = (v) => w.document.querySelector('[data-theme-choice="' + v + '"]');
  buttons('dark').click();
  assert.equal(root.getAttribute('data-theme'), 'dark');
  assert.equal(buttons('dark').getAttribute('aria-pressed'), 'true');
  assert.equal(buttons('light').getAttribute('aria-pressed'), 'false');
  assert.equal(buttons('auto').getAttribute('aria-pressed'), 'false');
});

test('the current mode is marked on the buttons at load', () => {
  const { w } = load();
  assert.equal(w.document.querySelector('[data-theme-choice="auto"]').getAttribute('aria-pressed'), 'true');
});

test('the browser bar colour follows the theme', () => {
  const { w, theme } = load();
  const meta = () => w.document.querySelector('meta[name="theme-color"]').getAttribute('content');
  const lightColor = meta();
  theme.set('dark');
  assert.notEqual(meta(), lightColor);
  theme.set('light');
  assert.equal(meta(), lightColor);
});

test('storage that throws does not break the page', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const { theme, root } = load({ storage: broken });
  theme.set('dark');
  assert.equal(root.getAttribute('data-theme'), 'dark');
});

test('index.html has dark rules for the cards, text and the broadcast panel', () => {
  for (const selector of ['.card', '.card-primary', '.tp-switches', '.interval-row', '.card-value-xl']) {
    assert.ok(
      new RegExp('html\\[data-theme="dark"\\][^{]*' + selector.replace('.', '\\.')).test(html),
      'missing dark rule for ' + selector
    );
  }
});

test('the theme buttons are on the page', () => {
  for (const v of ['light', 'dark', 'auto']) {
    assert.ok(html.includes('data-theme-choice="' + v + '"'), 'missing button ' + v);
  }
});
