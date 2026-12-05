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
// The broadcast bar (main screen) and the settings screen are separate sections of the page.
const topSection = (html.match(/<section id="trackerPanel"[\s\S]*?<\/section>/) || [])[0];
const toggleSection = (html.match(/<section id="tpBar"[\s\S]*?<\/section>/) || [])[0];
const barSection = topSection && toggleSection ? topSection + toggleSection : undefined;
const settingsSection = (html.match(/<section id="settingsView"[\s\S]*?<\/section>/) || [])[0];
const section = barSection && settingsSection ? barSection + settingsSection : undefined;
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
      aprsEnabled: true,
      snEnabled: false,
      snLoggedIn: false,
      snUsername: '',
      snMarker: '',
      keepScreenOn: false,
      ...(overrides.settings || {}),
    },
    status: { running: false, lastFix: null, lastSentAt: -1, nextSendAt: -1, lastError: null, snLastSentAt: -1, snNextSendAt: -1, snLastError: null, ...(overrides.status || {}) },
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
    if (values.aprsEnabled !== undefined) plugin.state.settings.aprsEnabled = values.aprsEnabled;
    if (values.snEnabled !== undefined) plugin.state.settings.snEnabled = values.snEnabled;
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
  plugin.snLogin = async (values) => {
    plugin.calls.push(['snLogin', values]);
    if (behaviour.snLogin) await behaviour.snLogin(values);
    plugin.state.settings.snLoggedIn = true;
    plugin.state.settings.snUsername = values.username;
    return snapshot();
  };
  plugin.snLogout = async () => {
    plugin.calls.push(['snLogout']);
    plugin.state.settings.snLoggedIn = false;
    plugin.state.settings.snEnabled = false;
    plugin.state.settings.snUsername = '';
    return snapshot();
  };
  plugin.setKeepScreenOn = async (values) => {
    plugin.calls.push(['setKeepScreenOn', values]);
    if (behaviour.setKeepScreenOn) await behaviour.setKeepScreenOn(values);
    plugin.state.settings.keepScreenOn = !!values.enabled;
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
async function ready(stateOverrides = {}, behaviour = {}, opts = {}) {
  const plugin = makePlugin(stateOverrides, behaviour);
  const w = load();
  const timers = [];
  await w.TrackerPanel.init(w.document, plugin, {
    setInterval: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    ...opts,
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
    aprsEnabled: true,
    snEnabled: false,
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

// ---- service switches and Spotter Network -----------------------------------------

const loggedIn = (extra = {}) => ({ settings: { snLoggedIn: true, snUsername: 'mikew', snMarker: '31799', ...extra } });
const change = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }));

test('service checkboxes reflect the saved state', async () => {
  const { $ } = await ready(loggedIn({ aprsEnabled: false, snEnabled: true }));
  assert.equal($('tpAprsOn').checked, false);
  assert.equal($('tpSnOn').checked, true);
});

test('APRS-IS is checked and Spotter Network unchecked by default', async () => {
  const { $ } = await ready();
  assert.equal($('tpAprsOn').checked, true);
  assert.equal($('tpSnOn').checked, false);
});

test('Spotter Network checkbox is disabled until you log in', async () => {
  const out = await ready();
  assert.equal(out.$('tpSnOn').disabled, true);
  const inn = await ready(loggedIn());
  assert.equal(inn.$('tpSnOn').disabled, false);
});

test('login form shows when logged out and the account shows when logged in', async () => {
  const out = await ready();
  assert.equal(out.$('tpSnLoggedOut').hidden, false);
  assert.equal(out.$('tpSnLoggedIn').hidden, true);
  const inn = await ready(loggedIn());
  assert.equal(inn.$('tpSnLoggedOut').hidden, true);
  assert.equal(inn.$('tpSnLoggedIn').hidden, false);
  assert.match(inn.$('tpSnWho').textContent, /mikew/);
});

test('Spotter Network password is a password field and is never filled in', async () => {
  const { $ } = await ready();
  assert.equal($('tpSnPass').type, 'password');
  assert.equal($('tpSnPass').getAttribute('autocomplete'), 'off');
  assert.equal($('tpSnPass').value, '');
});

test('logging in sends the credentials, clears the password and shows the account', async () => {
  const { plugin, $ } = await ready();
  $('tpSnUser').value = '  mikew ';
  $('tpSnPass').value = 'hunter2';
  $('tpSnLoginBtn').click();
  await tick();
  const call = plugin.calls.find((c) => c[0] === 'snLogin');
  assert.deepEqual(JSON.parse(JSON.stringify(call[1])), { username: 'mikew', password: 'hunter2' });
  assert.equal($('tpSnPass').value, '');
  assert.equal($('tpSnLoggedIn').hidden, false);
  assert.equal($('tpSnLoggedOut').hidden, true);
});

test('a failed login shows the error and keeps the login form', async () => {
  const { $ } = await ready({}, {
    snLogin: async () => {
      throw new Error('Spotter Network rejected the username or password');
    },
  });
  $('tpSnUser').value = 'mikew';
  $('tpSnPass').value = 'wrong';
  $('tpSnLoginBtn').click();
  await tick();
  assert.equal($('tpError').hidden, false);
  assert.match($('tpError').textContent, /rejected the username or password/);
  assert.equal($('tpSnLoggedOut').hidden, false);
});

test('logging out calls the plugin and brings back the login form', async () => {
  const { plugin, $ } = await ready(loggedIn({ snEnabled: true }));
  $('tpSnLogoutBtn').click();
  await tick();
  assert.ok(plugin.names().includes('snLogout'));
  assert.equal($('tpSnLoggedOut').hidden, false);
  assert.equal($('tpSnOn').checked, false);
});

test('saving sends the service switches', async () => {
  const { plugin, $ } = await ready(loggedIn());
  $('tpAprsOn').checked = false;
  $('tpSnOn').checked = true;
  $('tpSave').click();
  await tick();
  const saved = JSON.parse(JSON.stringify(plugin.calls.find((c) => c[0] === 'saveSettings')[1]));
  assert.equal(saved.aprsEnabled, false);
  assert.equal(saved.snEnabled, true);
});

test('changing a switch while broadcasting saves right away', async () => {
  const { plugin, $ } = await ready({ ...loggedIn({ callsign: 'WX0MIK-2', passcodeSet: true }), status: { running: true } });
  $('tpSnOn').checked = true;
  change($('tpSnOn'));
  await tick();
  assert.ok(plugin.names().includes('saveSettings'));
});

test('changing a switch while off does not save', async () => {
  const { plugin, $ } = await ready(loggedIn());
  $('tpSnOn').checked = true;
  change($('tpSnOn'));
  await tick();
  assert.equal(plugin.names().includes('saveSettings'), false);
});

test('Spotter Network status says off when it is switched off', async () => {
  const { $ } = await ready(loggedIn());
  assert.match($('tpSnStatus').textContent, /Spotter Network: off/);
});

test('Spotter Network status waits for the first send while broadcasting', async () => {
  const { $ } = await ready({ ...loggedIn({ snEnabled: true }), status: { running: true } });
  assert.match($('tpSnStatus').textContent, /waiting for the first/i);
});

test('Spotter Network status shows last sent and next times', async () => {
  const last = Date.UTC(2026, 11, 4, 16, 5, 0);
  const next = last + 300000;
  const { $ } = await ready({ ...loggedIn({ snEnabled: true }), status: { running: true, snLastSentAt: last, snNextSendAt: next } });
  const text = $('tpSnStatus').textContent;
  assert.match(text, /last sent/i);
  assert.ok(text.includes(fmt(last)), `expected ${fmt(last)} in "${text}"`);
  assert.ok(text.includes(fmt(next)), `expected ${fmt(next)} in "${text}"`);
});

test('a Spotter Network error is shown with its name', async () => {
  const { $ } = await ready({ ...loggedIn({ snEnabled: true }), status: { running: true, snLastError: 'Spotter Network refused the request (HTTP 403).' } });
  assert.equal($('tpError').hidden, false);
  assert.match($('tpError').textContent, /Spotter Network/);
  assert.match($('tpError').textContent, /403/);
});

test('a stale Spotter Network error is hidden once it is switched off', async () => {
  const { $ } = await ready({ ...loggedIn({ snEnabled: false }), status: { snLastError: 'old problem' } });
  assert.equal($('tpError').hidden, true);
});

test('polling refreshes the Spotter Network status', async () => {
  const { plugin, timers, $ } = await ready({ ...loggedIn({ snEnabled: true }), status: { running: true } });
  const last = Date.UTC(2026, 11, 4, 16, 5, 0);
  plugin.state.status.snLastSentAt = last;
  plugin.state.status.snNextSendAt = last + 300000;
  timers[0].fn();
  await tick();
  assert.ok($('tpSnStatus').textContent.includes(fmt(last)));
});

test('polling does not overwrite a Spotter Network username being typed', async () => {
  const { timers, $ } = await ready();
  $('tpSnUser').value = 'typing';
  timers[0].fn();
  await tick();
  assert.equal($('tpSnUser').value, 'typing');
});

test('the Spotter Network section warns that the marker lingers after you stop', async () => {
  const { $ } = await ready();
  assert.match($('settingsView').textContent, /linger/i);
});

test('APRS-IS off is mentioned in the status line', async () => {
  const { $ } = await ready({ settings: { aprsEnabled: false } });
  assert.match($('tpStatus').textContent, /APRS-IS off/);
});

test('an older plugin without Spotter Network fields still works', async () => {
  const plugin = makePlugin();
  for (const key of ['aprsEnabled', 'snEnabled', 'snLoggedIn', 'snUsername', 'snMarker']) delete plugin.state.settings[key];
  for (const key of ['snLastSentAt', 'snNextSendAt', 'snLastError']) delete plugin.state.status[key];
  const w = load();
  await w.TrackerPanel.init(w.document, plugin, { setInterval: () => 1 });
  assert.equal(w.document.getElementById('tpAprsOn').checked, true);
  assert.equal(w.document.getElementById('tpSnOn').disabled, true);
  assert.equal(w.document.getElementById('tpError').hidden, true);
});

// ---- built-in help ------------------------------------------------------------

test('help is on the settings screen and collapsed by default', async () => {
  const { $ } = await ready();
  assert.ok($('tpHelp'), 'expected <details id="tpHelp">');
  assert.equal($('tpHelp').tagName, 'DETAILS');
  assert.equal($('tpHelp').open, false);
  assert.match($('tpHelp').querySelector('summary').textContent, /help/i);
  assert.ok($('settingsView').contains($('tpHelp')));
});

test('help has a section for each topic', async () => {
  const { $ } = await ready();
  for (const id of ['tpHelpStart', 'tpHelpPasscode', 'tpHelpBattery', 'tpHelpStop', 'tpHelpPrivacy']) {
    assert.ok($(id), `missing help section ${id}`);
    assert.ok($(id).textContent.trim().length > 40, `${id} is too short`);
  }
});

test('getting started is a short numbered list', async () => {
  const { $ } = await ready();
  const steps = $('tpHelpStart').querySelectorAll('ol > li');
  assert.ok(steps.length >= 3 && steps.length <= 6, `expected 3 to 6 steps, got ${steps.length}`);
  assert.match($('tpHelpStart').textContent, /all the time/i);
});

test('passcode help says it comes from the callsign and is not a website password', async () => {
  const { $ } = await ready();
  const text = $('tpHelpPasscode').textContent;
  assert.match(text, /callsign/i);
  assert.match(text, /not .*password/i);
});

test('battery help tells Samsung users to choose Unrestricted', async () => {
  const { $ } = await ready();
  assert.match($('tpHelpBattery').textContent, /Unrestricted/);
  assert.match($('tpHelpBattery').textContent, /Samsung/);
});

test('stopping help covers the toggle, the notification, and the lingering marker', async () => {
  const { $ } = await ready();
  const text = $('tpHelpStop').textContent;
  assert.match(text, /toggle/i);
  assert.match(text, /notification/i);
  assert.match(text, /linger/i);
});

test('privacy help says the position is public and where it goes', async () => {
  const { $ } = await ready();
  const text = $('tpHelpPrivacy').textContent;
  assert.match(text, /public/i);
  assert.match(text, /APRS-IS/);
  assert.match(text, /Spotter Network/);
  assert.match(text, /never stored|not stored/i);
});

test('help is plain text with no links or scripts', async () => {
  const { $ } = await ready();
  assert.equal($('tpHelp').querySelector('a'), null);
  assert.equal($('tpHelp').querySelector('script'), null);
});

// ---- collapsible panel and keep-screen-on -----------------------------------------------

test('the panel can be collapsed and starts open', async () => {
  const { $ } = await ready();
  const body = $('tpCollapse');
  assert.equal(body.tagName, 'DETAILS');
  assert.equal(body.open, true);
  assert.equal($('tpToggle').closest('#tpCollapse'), null, 'the big toggle is always visible, outside the collapsible part');
});

test('the collapsed summary line shows the broadcast state', async () => {
  const off = await ready();
  assert.match(off.$('tpSummary').textContent, /OFF/);
  const on = await ready({ status: { running: true } });
  assert.match(on.$('tpSummary').textContent, /BROADCASTING/);
});

test('the collapsed summary line shows the last error state', async () => {
  const { $ } = await ready({ status: { running: true, lastError: 'Network error' } });
  assert.match($('tpSummary').textContent, /problem/i);
});

test('keep screen on starts unticked and follows the saved setting', async () => {
  assert.equal((await ready()).$('tpKeepAwake').checked, false);
  assert.equal((await ready({ settings: { keepScreenOn: true } })).$('tpKeepAwake').checked, true);
});

test('ticking keep screen on tells the plugin, even when not broadcasting', async () => {
  const { $, plugin } = await ready();
  $('tpKeepAwake').checked = true;
  change($('tpKeepAwake'));
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(plugin.calls.filter((c) => c[0] === 'setKeepScreenOn').map((c) => c[1]))), [{ enabled: true }]);
  assert.equal(plugin.names().includes('start'), false);
  assert.equal(plugin.names().includes('saveSettings'), false);
});

test('unticking keep screen on tells the plugin', async () => {
  const { $, plugin } = await ready({ settings: { keepScreenOn: true } });
  $('tpKeepAwake').checked = false;
  change($('tpKeepAwake'));
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(plugin.calls.filter((c) => c[0] === 'setKeepScreenOn').map((c) => c[1]))), [{ enabled: false }]);
});

test('a failed keep screen on change is undone and explained', async () => {
  const { $ } = await ready({}, { setKeepScreenOn: async () => { throw new Error('No window'); } });
  $('tpKeepAwake').checked = true;
  change($('tpKeepAwake'));
  await tick();
  assert.equal($('tpKeepAwake').checked, false);
  assert.match($('tpError').textContent, /No window/);
});

test('help recommends keeping the phone plugged in while broadcasting', async () => {
  const { $ } = await ready();
  assert.match($('tpHelpBattery').textContent, /plugged in/i);
  assert.match($('tpHelpBattery').textContent, /charger|power/i);
});

// ---- compact bar on the main screen ------------------------------------------------------

test('the broadcast bar says which services are on', async () => {
  const both = await ready({ settings: { aprsEnabled: true, snEnabled: true, snLoggedIn: true } });
  assert.match(both.$('tpServices').textContent, /APRS-IS/);
  assert.match(both.$('tpServices').textContent, /Spotter Network/);
  const aprsOnly = await ready({ settings: { aprsEnabled: true, snEnabled: false } });
  assert.match(aprsOnly.$('tpServices').textContent, /APRS-IS/);
  assert.doesNotMatch(aprsOnly.$('tpServices').textContent, /Spotter Network/);
});

test('the broadcast bar warns when no service is selected', async () => {
  const { $ } = await ready({ settings: { aprsEnabled: false, snEnabled: false } });
  assert.match($('tpServices').textContent, /no service|none/i);
});

test('the broadcast settings are revealed when the app panel starts', async () => {
  const { $ } = await ready();
  assert.equal($('tpSettings').hidden, false);
});

// ---- the native fix is handed to the page --------------------------------------------------

const FIX = { latitude: 44.1, longitude: -94.03, accuracy: 7, timestamp: 111 };
const pollOnce = async (timers) => { timers[0].fn(); await tick(); await tick(); };

test('a running service fix is handed to the page', async () => {
  const seen = [];
  await ready({ status: { running: true, lastFix: FIX } }, {}, { onFix: (f) => seen.push(JSON.parse(JSON.stringify(f))) });
  assert.deepEqual(seen, [FIX]);
});

test('no fix means the page is not called', async () => {
  const seen = [];
  await ready({ status: { running: true, lastFix: null } }, {}, { onFix: (f) => seen.push(f) });
  assert.equal(seen.length, 0);
});

test('a fix is ignored when the service is not running', async () => {
  const seen = [];
  await ready({ status: { running: false, lastFix: FIX } }, {}, { onFix: (f) => seen.push(f) });
  assert.equal(seen.length, 0);
});

test('the same fix is handed over once, a newer one again', async () => {
  const seen = [];
  const { plugin, timers } = await ready({ status: { running: true, lastFix: FIX } }, {}, { onFix: (f) => seen.push(JSON.parse(JSON.stringify(f))) });
  await pollOnce(timers);
  assert.equal(seen.length, 1);
  plugin.state.status.lastFix = { ...FIX, latitude: 44.2, timestamp: 222 };
  await pollOnce(timers);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].timestamp, 222);
});

test('stopping tells the page the feed ended', async () => {
  const seen = [];
  const { plugin, timers } = await ready({ status: { running: true, lastFix: FIX } }, {}, { onFix: (f) => seen.push(f && JSON.parse(JSON.stringify(f))) });
  plugin.state.status.running = false;
  await pollOnce(timers);
  assert.equal(seen[seen.length - 1], null);
});

test('a page that does not listen for fixes is fine', async () => {
  const { $ } = await ready({ status: { running: true, lastFix: FIX } });
  assert.ok($('tpStatus'));
});

test('coming back to the foreground reads the state at once', async () => {
  const { w, plugin } = await ready({ status: { running: true, lastFix: FIX } });
  const before = plugin.calls.filter((c) => c[0] === 'getState').length;
  Object.defineProperty(w.document, 'visibilityState', { get: () => 'visible', configurable: true });
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  await tick();
  assert.equal(plugin.calls.filter((c) => c[0] === 'getState').length, before + 1);
});

// ---- the big button lives in the bottom bar --------------------------------

test('the bottom bar is revealed together with the top panel', async () => {
  const { $ } = await ready();
  assert.equal($('trackerPanel').hidden, false);
  assert.equal($('tpBar').hidden, false);
});

test('the bottom bar stays hidden outside the native app', () => {
  const w = load();
  assert.equal(w.document.getElementById('tpBar').hidden, true);
});

test('the bottom bar is also revealed, with a disabled button, when the plugin is missing', async () => {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${section}</body></html>`, { runScripts: 'outside-only' });
  const w = dom.window;
  openWindows.push(w);
  w.Capacitor = { isNativePlatform: () => true, Plugins: {} };
  w.eval(script);
  await w.TrackerPanel.ready;
  assert.equal(w.document.getElementById('tpBar').hidden, false);
  assert.equal(w.document.getElementById('tpToggle').disabled, true);
});

test('the top indicator and the bottom button both follow the broadcast state', async () => {
  const { $ } = await ready({ status: { running: true } });
  assert.match($('tpSummary').textContent, /BROADCASTING/);
  assert.match($('tpToggle').textContent, /BROADCASTING/);
  assert.equal($('tpToggle').getAttribute('aria-pressed'), 'true');
});
