'use strict';

// Tests for the native-app "Broadcast" panel in index.html.
// The panel is a self-contained <section id="trackerPanel"> plus <script id="trackerPanelScript">,
// extracted here and loaded into jsdom with a mocked Capacitor "Tracker" plugin.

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
const section = (html.match(/<section id="trackerPanel"[\s\S]*?<\/section>/) || [])[0];
const script = (html.match(/<script id="trackerPanelScript">([\s\S]*?)<\/script>/) || [])[1];

function baseState(overrides = {}) {
  return {
    settings: {
      callsign: '',
      passcodeSet: false,
      host: 'rotate.aprs2.net',
      port: 14580,
      symbolTable: '/',
      symbolCode: '>',
      comment: 'SKYWARN spotter',
      intervalMinutes: 5,
      ...(overrides.settings || {}),
    },
    status: { running: false, lastSentAt: -1, nextSendAt: -1, lastError: null, ...(overrides.status || {}) },
    permissions: { location: 'granted', notifications: 'granted', backgroundLocation: 'granted', ...(overrides.permissions || {}) },
    allowedIntervals: [1, 2, 5, 10, 15],
  };
}

/** A mock Tracker plugin that records calls and keeps its own state. */
function makePlugin(stateOverrides = {}, behaviour = {}) {
  const plugin = { calls: [], state: baseState(stateOverrides) };
  const snapshot = () => JSON.parse(JSON.stringify(plugin.state));
  plugin.getState = async () => {
    plugin.calls.push(['getState']);
    return snapshot();
  };
  plugin.saveSettings = async (values) => {
    plugin.calls.push(['saveSettings', values]);
    if (behaviour.saveSettings) await behaviour.saveSettings(values);
    return snapshot();
  };
  plugin.start = async () => {
    plugin.calls.push(['start']);
    if (behaviour.start) await behaviour.start();
    plugin.state.status.running = true;
    return snapshot();
  };
  plugin.requestBackgroundLocation = async () => {
    plugin.calls.push(['requestBackgroundLocation']);
    if (behaviour.requestBackground) await behaviour.requestBackground();
    plugin.state.permissions.backgroundLocation = 'granted';
    return snapshot();
  };
  plugin.stop = async () => {
    plugin.calls.push(['stop']);
    plugin.state.status.running = false;
    return snapshot();
  };
  plugin.names = () => plugin.calls.map((c) => c[0]);
  return plugin;
}

function load({ plugin } = {}) {
  assert.ok(section, 'index.html must contain <section id="trackerPanel">');
  assert.ok(script, 'index.html must contain <script id="trackerPanelScript">');
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${section}</body></html>`, {
    runScripts: 'outside-only',
  });
  const w = dom.window;
  openWindows.push(w);
  if (plugin) {
    w.Capacitor = {
      isNativePlatform: () => true,
      registerPlugin: (name) => {
        assert.equal(name, 'Tracker');
        return plugin;
      },
    };
  }
  w.eval(script);
  return w;
}

/** Loads the panel and runs init with a captured poll timer. */
async function ready(stateOverrides = {}, behaviour = {}) {
  const plugin = makePlugin(stateOverrides, behaviour);
  const w = load();
  const timers = [];
  await w.TrackerPanel.init(w.document, plugin, {
    setInterval: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
  });
  const $ = (id) => w.document.getElementById(id);
  return { w, plugin, timers, $ };
}

const fmt = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// ---- presence and visibility ------------------------------------------------

test('index.html contains the tracker panel markup and script', () => {
  assert.ok(section);
  assert.ok(script);
});

test('panel is hidden when not running inside the native app', () => {
  const w = load();
  assert.equal(w.document.getElementById('trackerPanel').hidden, true);
  assert.equal(w.TrackerPanel.ready, undefined);
});

test('inside the native app the panel is shown and state is loaded', async () => {
  const plugin = makePlugin();
  const w = load({ plugin });
  await w.TrackerPanel.ready;
  assert.equal(w.document.getElementById('trackerPanel').hidden, false);
  assert.ok(plugin.names().includes('getState'));
});

// The real Android bridge in a bundler-free page exposes plugins as Capacitor.Plugins.<Name>
// and has no registerPlugin function (found on a real device).
test('works when Capacitor only exposes Plugins.Tracker and has no registerPlugin', async () => {
  assert.ok(section && script);
  const plugin = makePlugin();
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${section}</body></html>`, { runScripts: 'outside-only' });
  const w = dom.window;
  openWindows.push(w);
  w.Capacitor = { isNativePlatform: () => true, Plugins: { Tracker: plugin } };
  w.eval(script);
  await w.TrackerPanel.ready;
  assert.equal(w.document.getElementById('trackerPanel').hidden, false);
  assert.ok(plugin.names().includes('getState'));
  assert.equal(w.document.getElementById('tpError').hidden, true);
});

test('native app without the Tracker plugin shows a clear error instead of crashing', async () => {
  assert.ok(section && script);
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${section}</body></html>`, { runScripts: 'outside-only' });
  const w = dom.window;
  openWindows.push(w);
  w.Capacitor = { isNativePlatform: () => true, Plugins: {} };
  w.eval(script);
  await w.TrackerPanel.ready;
  assert.equal(w.document.getElementById('trackerPanel').hidden, false);
  assert.equal(w.document.getElementById('tpError').hidden, false);
  assert.match(w.document.getElementById('tpError').textContent, /not available/i);
});

// ---- filling the form -------------------------------------------------------

test('fills the form from the saved settings', async () => {
  const { $ } = await ready({
    settings: { callsign: 'WX0MIK-2', host: 'noam.aprs2.net', port: 14580, comment: 'Chasing', symbolTable: '/', symbolCode: '[' },
  });
  assert.equal($('tpCallsign').value, 'WX0MIK-2');
  assert.equal($('tpHost').value, 'noam.aprs2.net');
  assert.equal($('tpPort').value, '14580');
  assert.equal($('tpComment').value, 'Chasing');
  assert.equal($('tpSymbolTable').value, '/');
  assert.equal($('tpSymbolCode').value, '[');
});

test('interval select offers the allowed intervals with the current one selected', async () => {
  const { $ } = await ready({ settings: { intervalMinutes: 10 } });
  const values = Array.from($('tpInterval').options).map((o) => o.value);
  assert.deepEqual(values, ['1', '2', '5', '10', '15']);
  assert.equal($('tpInterval').value, '10');
});

test('passcode is a password field, never prefilled, and the placeholder says when one is stored', async () => {
  const stored = await ready({ settings: { passcodeSet: true } });
  assert.equal(stored.$('tpPasscode').type, 'password');
  assert.equal(stored.$('tpPasscode').getAttribute('autocomplete'), 'off');
  assert.equal(stored.$('tpPasscode').value, '');
  assert.match(stored.$('tpPasscode').placeholder, /saved/i);

  const empty = await ready({ settings: { passcodeSet: false } });
  assert.doesNotMatch(empty.$('tpPasscode').placeholder, /saved/i);
});

// ---- toggle label -----------------------------------------------------------

test('toggle shows OFF and aria-pressed false when not broadcasting', async () => {
  const { $ } = await ready();
  assert.match($('tpToggle').textContent, /OFF/);
  assert.equal($('tpToggle').getAttribute('aria-pressed'), 'false');
});

test('toggle shows BROADCASTING and aria-pressed true when running', async () => {
  const { $ } = await ready({ status: { running: true } });
  assert.match($('tpToggle').textContent, /BROADCASTING/);
  assert.equal($('tpToggle').getAttribute('aria-pressed'), 'true');
});

// ---- turning on and off -----------------------------------------------------

test('turning on saves the form then starts, in that order', async () => {
  const { plugin, $ } = await ready({ settings: { callsign: 'WX0MIK-2', passcodeSet: true } });
  $('tpToggle').click();
  await tick();
  assert.deepEqual(plugin.names().filter((n) => n !== 'getState'), ['saveSettings', 'start']);
  assert.match($('tpToggle').textContent, /BROADCASTING/);
});

test('turning on sends the typed form values', async () => {
  const { plugin, $ } = await ready();
  $('tpCallsign').value = 'wx0mik-2';
  $('tpPasscode').value = '12345';
  $('tpHost').value = 'noam.aprs2.net';
  $('tpPort').value = '14580';
  $('tpSymbolTable').value = '/';
  $('tpSymbolCode').value = '>';
  $('tpComment').value = 'Hello';
  $('tpInterval').value = '10';
  $('tpToggle').click();
  await tick();
  // jsdom builds the object in its own realm, so compare it as plain data.
  const saved = JSON.parse(JSON.stringify(plugin.calls.find((c) => c[0] === 'saveSettings')[1]));
  assert.deepEqual(saved, {
    callsign: 'wx0mik-2',
    passcode: '12345',
    host: 'noam.aprs2.net',
    port: 14580,
    symbolTable: '/',
    symbolCode: '>',
    comment: 'Hello',
    intervalMinutes: 10,
  });
});

test('passcode is left out of the save when the field is empty', async () => {
  const { plugin, $ } = await ready({ settings: { callsign: 'WX0MIK-2', passcodeSet: true } });
  $('tpToggle').click();
  await tick();
  const saved = plugin.calls.find((c) => c[0] === 'saveSettings')[1];
  assert.equal('passcode' in saved, false);
});

test('passcode field is cleared after a successful save', async () => {
  const { $ } = await ready();
  $('tpPasscode').value = '12345';
  $('tpSave').click();
  await tick();
  assert.equal($('tpPasscode').value, '');
});

test('does not start when saving fails, and shows the error', async () => {
  const { plugin, $ } = await ready({}, {
    saveSettings: async () => {
      throw new Error('Callsign must be 3 to 6 letters or digits');
    },
  });
  $('tpToggle').click();
  await tick();
  assert.equal(plugin.names().includes('start'), false);
  assert.equal($('tpError').hidden, false);
  assert.match($('tpError').textContent, /Callsign must be 3 to 6/);
  assert.match($('tpToggle').textContent, /OFF/);
});

test('shows the error when starting fails', async () => {
  const { $ } = await ready({}, {
    start: async () => {
      throw new Error('Location permission was denied');
    },
  });
  $('tpToggle').click();
  await tick();
  assert.equal($('tpError').hidden, false);
  assert.match($('tpError').textContent, /Location permission was denied/);
});

test('turning off calls stop and not start', async () => {
  const { plugin, $ } = await ready({ status: { running: true } });
  $('tpToggle').click();
  await tick();
  assert.deepEqual(plugin.names().filter((n) => n !== 'getState'), ['stop']);
  assert.match($('tpToggle').textContent, /OFF/);
});

test('a second tap while a call is pending is ignored', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { plugin, $ } = await ready({}, { saveSettings: () => gate });
  $('tpToggle').click();
  $('tpToggle').click();
  await tick();
  release();
  await tick();
  await tick();
  assert.equal(plugin.names().filter((n) => n === 'saveSettings').length, 1);
  assert.equal(plugin.names().filter((n) => n === 'start').length, 1);
});

test('Save button saves without starting', async () => {
  const { plugin, $ } = await ready();
  $('tpSave').click();
  await tick();
  assert.deepEqual(plugin.names().filter((n) => n !== 'getState'), ['saveSettings']);
});

// ---- status line ------------------------------------------------------------

test('status says not broadcasting when off', async () => {
  const { $ } = await ready();
  assert.match($('tpStatus').textContent, /Not broadcasting/);
});

test('status waits for the first fix when running with nothing sent yet', async () => {
  const { $ } = await ready({ status: { running: true } });
  assert.match($('tpStatus').textContent, /Waiting for the first GPS fix/);
});

test('status shows last sent and next send times when running', async () => {
  const last = Date.UTC(2026, 11, 4, 16, 5, 0);
  const next = last + 5 * 60 * 1000;
  const { $ } = await ready({ status: { running: true, lastSentAt: last, nextSendAt: next } });
  const text = $('tpStatus').textContent;
  assert.match(text, /Last sent/);
  assert.ok(text.includes(fmt(last)), `expected ${fmt(last)} in "${text}"`);
  assert.match(text, /next about/i);
  assert.ok(text.includes(fmt(next)), `expected ${fmt(next)} in "${text}"`);
});

test('status mentions the last send when off but one happened earlier', async () => {
  const last = Date.UTC(2026, 11, 4, 16, 5, 0);
  const { $ } = await ready({ status: { running: false, lastSentAt: last } });
  assert.match($('tpStatus').textContent, /Not broadcasting/);
  assert.ok($('tpStatus').textContent.includes(fmt(last)));
});

test('a stored last error is shown', async () => {
  const { $ } = await ready({ status: { running: true, lastError: 'Network error: SocketTimeoutException' } });
  assert.equal($('tpError').hidden, false);
  assert.match($('tpError').textContent, /Network error/);
});

test('no error box when there is no error', async () => {
  const { $ } = await ready();
  assert.equal($('tpError').hidden, true);
});

// ---- polling ----------------------------------------------------------------

test('polls the plugin every five seconds and updates the status', async () => {
  const { plugin, timers, $ } = await ready({ status: { running: true } });
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 5000);
  const last = Date.UTC(2026, 11, 4, 16, 5, 0);
  plugin.state.status.lastSentAt = last;
  plugin.state.status.nextSendAt = last + 300000;
  timers[0].fn();
  await tick();
  assert.ok($('tpStatus').textContent.includes(fmt(last)));
});

test('polling does not overwrite what the user is typing', async () => {
  const { plugin, timers, $ } = await ready({ settings: { comment: 'saved comment' } });
  $('tpComment').value = 'typing something new';
  plugin.state.settings.comment = 'saved comment';
  timers[0].fn();
  await tick();
  assert.equal($('tpComment').value, 'typing something new');
});

// ---- safety -----------------------------------------------------------------

test('error text is inserted as text, never as HTML', async () => {
  const { w, $ } = await ready({}, {
    start: async () => {
      throw new Error('<img src=x onerror="window.pwned=1">');
    },
  });
  $('tpToggle').click();
  await tick();
  assert.equal($('tpError').querySelector('img'), null);
  assert.equal(w.pwned, undefined);
  assert.ok($('tpError').textContent.includes('<img'));
});

test('saved comment is inserted as a value, never as HTML', async () => {
  const { $ } = await ready({ settings: { comment: '"><img src=x>' } });
  assert.equal($('tpComment').value, '"><img src=x>');
  assert.equal($('trackerPanel').querySelector('img'), null);
});

// ---- "Allow all the time" prompt ---------------------------------------------

test('hint and button are hidden when location is allowed all the time', async () => {
  const { $ } = await ready();
  assert.equal($('tpBackground').hidden, true);
});

test('hint and button are shown when location is not allowed all the time', async () => {
  const { $ } = await ready({ permissions: { backgroundLocation: 'denied' } });
  assert.equal($('tpBackground').hidden, false);
  assert.match($('tpBackground').textContent, /all the time/i);
  assert.match($('tpBackgroundBtn').textContent, /all the time/i);
});

test('tapping the button asks the plugin and hides the hint once granted', async () => {
  const { plugin, $ } = await ready({ permissions: { backgroundLocation: 'denied' } });
  $('tpBackgroundBtn').click();
  await tick();
  assert.deepEqual(plugin.names().filter((n) => n !== 'getState'), ['requestBackgroundLocation']);
  assert.equal($('tpBackground').hidden, true);
});

test('the hint stays when the user does not grant it', async () => {
  const { plugin, $ } = await ready({ permissions: { backgroundLocation: 'denied' } });
  plugin.requestBackgroundLocation = async () => {
    plugin.calls.push(['requestBackgroundLocation']);
    return JSON.parse(JSON.stringify(plugin.state));
  };
  $('tpBackgroundBtn').click();
  await tick();
  assert.equal($('tpBackground').hidden, false);
});

test('a failed background request shows the error', async () => {
  const { $ } = await ready({ permissions: { backgroundLocation: 'denied' } }, {
    requestBackground: async () => {
      throw new Error('Allow location first, then allow it all the time');
    },
  });
  $('tpBackgroundBtn').click();
  await tick();
  assert.equal($('tpError').hidden, false);
  assert.match($('tpError').textContent, /Allow location first/);
});

test('an older plugin without the permission field shows no hint', async () => {
  const plugin = makePlugin();
  delete plugin.state.permissions.backgroundLocation;
  const w = load();
  await w.TrackerPanel.init(w.document, plugin, { setInterval: () => 1 });
  assert.equal(w.document.getElementById('tpBackground').hidden, true);
});
