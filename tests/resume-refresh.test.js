'use strict';
/**
 * When the app or tab comes back to the foreground, the page should read GPS again at once
 * instead of waiting for the next timer tick (timers are throttled while the screen is off).
 * The logic is the <script id="resumeScript"> block in index.html.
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
const script = (html.match(/<script id="resumeScript">([\s\S]*?)<\/script>/) || [])[1];

function load({ lastUpdateAt = 0, visible = true } = {}) {
  assert.ok(script, 'index.html must contain <script id="resumeScript">');
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { runScripts: 'outside-only' });
  const w = dom.window;
  openWindows.push(w);
  w.eval(script);
  const state = { now: 1_000_000, lastUpdateAt, visible, calls: 0, throwOnRefresh: false };
  Object.defineProperty(w.document, 'visibilityState', { get: () => (state.visible ? 'visible' : 'hidden') });
  w.ResumeRefresh.create(w, w.document, {
    refresh: () => {
      state.calls++;
      if (state.throwOnRefresh) throw new Error('boom');
    },
    lastUpdateAt: () => state.lastUpdateAt,
    now: () => state.now,
  });
  const fire = (type, target) => (target || w.document).dispatchEvent(new w.Event(type));
  return { w, state, fire };
}

test('coming back to the foreground with an old position refreshes at once', () => {
  const { state, fire } = load({ lastUpdateAt: 1_000_000 - 120_000 });
  fire('visibilitychange');
  assert.equal(state.calls, 1);
});

test('a position that is only seconds old is left alone', () => {
  const { state, fire } = load({ lastUpdateAt: 1_000_000 - 5_000 });
  fire('visibilitychange');
  assert.equal(state.calls, 0);
});

test('going to the background does not refresh', () => {
  const { state, fire } = load({ lastUpdateAt: 0, visible: false });
  fire('visibilitychange');
  assert.equal(state.calls, 0);
});

test('having no position yet refreshes on return', () => {
  const { state, fire } = load({ lastUpdateAt: 0 });
  fire('visibilitychange');
  assert.equal(state.calls, 1);
});

test('the Capacitor resume event also refreshes', () => {
  const { state, fire } = load({ lastUpdateAt: 1_000_000 - 120_000 });
  fire('resume');
  assert.equal(state.calls, 1);
});

test('the window focus event also refreshes', () => {
  const { state, fire, w } = load({ lastUpdateAt: 1_000_000 - 120_000 });
  fire('focus', w);
  assert.equal(state.calls, 1);
});

test('several events at once refresh only once', () => {
  const { state, fire, w } = load({ lastUpdateAt: 1_000_000 - 120_000 });
  fire('visibilitychange');
  fire('resume');
  fire('focus', w);
  assert.equal(state.calls, 1);
});

test('a later return, after the gap, refreshes again', () => {
  const { state, fire } = load({ lastUpdateAt: 1_000_000 - 120_000 });
  fire('visibilitychange');
  state.now += 60_000;
  fire('visibilitychange');
  assert.equal(state.calls, 2);
});

test('a failing refresh does not break later events', () => {
  const { state, fire } = load({ lastUpdateAt: 1_000_000 - 120_000 });
  state.throwOnRefresh = true;
  fire('visibilitychange');
  state.throwOnRefresh = false;
  state.now += 60_000;
  fire('visibilitychange');
  assert.equal(state.calls, 2);
});

test('the page wires the refresh to a function that reads GPS and restarts the timer', () => {
  assert.match(html, /function refreshNow\(/);
  assert.match(html, /ResumeRefresh\.create\(window, document/);
});
