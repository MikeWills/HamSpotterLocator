'use strict';
/**
 * The map library (Leaflet) ships inside the app and the website instead of loading from a
 * public CDN, so the map works with no signal and no third-party host sees the user.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const JS = 'vendor/leaflet/leaflet.js';
const CSS = 'vendor/leaflet/leaflet.css';

function sri(file) {
  return 'sha256-' + crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('base64');
}

test('the page does not load anything from unpkg.com', () => {
  assert.doesNotMatch(html, /unpkg\.com/);
});

test('the page loads Leaflet from the local vendor folder', () => {
  assert.match(html, new RegExp('<script[^>]+src="' + JS.replace(/[./]/g, '\\$&') + '"'));
  assert.match(html, new RegExp('<link[^>]+href="' + CSS.replace(/[./]/g, '\\$&') + '"'));
});

test('the local Leaflet files exist and are version 1.9.4', () => {
  assert.ok(fs.existsSync(path.join(root, JS)), JS + ' is missing');
  assert.ok(fs.existsSync(path.join(root, CSS)), CSS + ' is missing');
  assert.match(fs.readFileSync(path.join(root, JS), 'utf8').slice(0, 300), /1\.9\.4/);
  assert.ok(fs.existsSync(path.join(root, 'vendor/leaflet/LICENSE')), 'Leaflet licence file is missing');
});

test('the integrity hashes in the page match the local files', () => {
  assert.ok(html.includes('integrity="' + sri(JS) + '"'), 'script hash does not match ' + JS);
  assert.ok(html.includes('integrity="' + sri(CSS) + '"'), 'stylesheet hash does not match ' + CSS);
});

test('the security policy no longer allows unpkg.com', () => {
  const csp = (html.match(/Content-Security-Policy" content="([^"]*)"/) || [])[1] || '';
  assert.ok(csp.length > 0);
  assert.doesNotMatch(csp, /unpkg/);
  assert.match(csp, /script-src[^;]*'self'/);
  assert.match(csp, /style-src[^;]*'self'/);
});

test('the app build copies the vendor folder into www', () => {
  execSync('npm run build:web', { cwd: root, stdio: 'ignore' });
  assert.ok(fs.existsSync(path.join(root, 'www', JS)), 'www/' + JS + ' is missing after build:web');
  assert.ok(fs.existsSync(path.join(root, 'www', CSS)), 'www/' + CSS + ' is missing after build:web');
});
