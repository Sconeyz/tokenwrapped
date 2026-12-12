// Accessibility basics that can be checked without a browser. The full checks (one h2
// per slide, focus rings, keyboard order, in Chromium, Firefox and WebKit) are run with
// Playwright outside the repo; see the Phase 3 notes in CLAUDE.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const tpl = fs.readFileSync(path.join(ROOT, 'template', 'wrapped.html'), 'utf8');

test('page has a language, a title and a page heading', () => {
  assert.match(tpl, /<html lang="en"/);
  assert.match(tpl, /<title>[^<]+<\/title>/);
  assert.match(tpl, /<h1 class="sr" id="page-title">/);
  assert.match(tpl, /document\.title = /);
});

test('every slide gets an h2, list titles are h3', () => {
  assert.match(tpl, /var tag = s\.id === 'title' \? 'h2' : 'p';/, 'title slide hero is the heading');
  assert.match(tpl, /'<h2 class="rsub">'/, 'other slips carry an h2');
  assert.match(tpl, /'<h2 class="eyebrow">Share card<\/h2>'/, 'card slide heading');
  assert.match(tpl, /'<h3 class="up">'/);
});

test('every chart has a text description', () => {
  // Clock, heatmap, streak ribbon (SVG) and the card with its barcode (canvas).
  assert.match(tpl, /class="chart clock"[^>]*role="img" aria-label="'/);
  assert.equal((tpl.match(/svg\.setAttribute\('role', 'img'\)/g) || []).length, 2, 'heatmap and ribbon are images');
  assert.match(tpl, /svg\.setAttribute\('aria-label', 'Heatmap with one square per day/);
  assert.match(tpl, /svg\.setAttribute\('aria-label', 'Streak ribbon:/);
  assert.match(tpl, /<canvas id="card-preview"[^>]*role="img" aria-label="' \+ esc\(cardDescription\(\)\)/);
  assert.match(tpl, /A barcode shows how busy each day was/);
});

test('keyboard: visible focus, arrow keys, live announcements', () => {
  assert.match(tpl, /:focus-visible \{ outline: 2px solid var\(--focus\)/);
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End']) assert.ok(tpl.includes(`'${key}'`), key);
  assert.match(tpl, /aria-live="polite"/);
  assert.match(tpl, /setAttribute\('inert', ''\)/, 'hidden slides are inert');
});
