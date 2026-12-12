// "Share on X" on the last slide. The share block of the page template (between its
// "share on X" marker comments) is run on its own in a vm context, with stand-ins for
// the browser (navigator, window.open) and for the rest of the page (card rendering,
// saving). Real clicks in Chromium, Firefox and WebKit, and the zero-network check on a
// loaded page, are part of the Playwright run outside the repo (see CLAUDE.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, runFixture, runCli, tmpDir, pageData, TOKSCALE } from './helpers.mjs';

const tpl = fs.readFileSync(path.join(ROOT, 'template', 'wrapped.html'), 'utf8');
const START = '// ---------- share on X';
const END = '// ---------- end share on X ----------';
const block = tpl.slice(tpl.indexOf(START), tpl.indexOf(END));
const REPO = /var REPO = '([^']+)';/.exec(tpl)[1];
const EXPECTED = 'My 2026 in AI. Make yours: npx @sconey/tokenwrapped github.com/Sconeyz/tokenwrapped';
const NOTE = 'Card saved. Attach it to your post on X.';

// Runs the share block with stand-ins. `calls` records render/save/open in order.
// `pointer`: 'fine' (mouse, the default), 'coarse' (touch), or null (no matchMedia).
function harness({ D = { year: 2026 }, navigator = {}, pointer = 'fine' } = {}) {
  const calls = [], warnings = [], errors = [], media = [];
  const win = { open: (...args) => { calls.push(['open', ...args]); return null; } };
  if (pointer) win.matchMedia = (q) => { media.push(q); return { matches: q === '(pointer: coarse)' && pointer === 'coarse' }; };
  const note = { textContent: '' };
  const blob = new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' });
  const ctx = {
    D, year: D.year, REPO, navigator, File,
    console: { warn: (m) => warnings.push(String(m)), error: (m) => errors.push(String(m)), log() {} },
    document: { getElementById: (id) => (id === 'share-note' ? note : null) },
    window: win,
    cardPng: (mode, done) => { calls.push(['render', mode]); done(blob); },
    pngName: (mode) => `tokenwrapped-${D.year}-${mode}.png`,
    saveBlob: (b, mode) => { calls.push(['save', mode]); assert.equal(b, blob, 'saves the rendered card'); },
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  return { ctx, calls, note, warnings, errors, blob, media };
}
const settle = () => new Promise((r) => setImmediate(r));
const intent = (text) => 'https://x.com/intent/post?text=' + encodeURIComponent(text);

// A navigator whose share sheet takes files; `outcome` decides how share() ends.
function sharingNavigator(outcome = () => Promise.resolve()) {
  const log = { canShare: [], share: [] };
  return {
    log,
    canShare(data) { log.canShare.push(data); return true; },
    share(data) { log.share.push(data); return outcome(); },
  };
}

test('share block is present and wired to the button click only', () => {
  assert.ok(tpl.indexOf(START) > 0 && tpl.indexOf(END) > tpl.indexOf(START), 'share block markers');
  assert.match(tpl, /<button type="button" id="share-x">Share on X<\/button>/, 'a real button with a plain text label');
  assert.match(tpl, /<p class="share-note" id="share-note" role="status"><\/p>/, 'the note is a status message');
  // window.open and the X address appear once, inside the share block.
  assert.equal((tpl.match(/window\.open\(/g) || []).length, 1);
  assert.ok(block.includes('window.open(intentUrl(shareText()), \'_blank\', \'noopener\')'));
  assert.equal((tpl.match(/x\.com/g) || []).length, 1);
  // The share sheet only on touch devices, and only when it takes files.
  assert.ok(block.includes("window.matchMedia('(pointer: coarse)').matches"));
  assert.ok(block.includes('canFiles = touchFirst() && !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));'));
  assert.ok(block.includes("var X_INTENT = 'https://x.com/intent/post?text=';"));
  // shareCard runs only from the button's click listener, never on load.
  const calls = tpl.match(/shareCard\(/g) || [];
  assert.equal(calls.length, 2, 'defined once, called once');
  assert.match(tpl, /sx\.addEventListener\('click', function \(\) \{ shareCard\(theme\); \}\)/);
});

test('loading the share code does nothing until a click', () => {
  const nav = sharingNavigator();
  const h = harness({ navigator: nav, pointer: 'coarse' });
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.media, []);
  assert.deepEqual(nav.log, { canShare: [], share: [] });
  assert.equal(h.note.textContent, '');
});

test('share text is exactly the agreed line, with the year from the data', () => {
  assert.equal(harness().ctx.shareText(), EXPECTED);
  assert.equal(harness({ D: { year: 2031 } }).ctx.shareText(), EXPECTED.replace('2026', '2031'));
});

test('share text holds no numbers, dates, machine labels or model names', () => {
  // Real generated data: the fixture logs with a Tokscale import, and the demo year
  // (two machines and a local model).
  const fixture = pageData(runFixture(['--tokscale', TOKSCALE]).out);
  const demoOut = tmpDir('share-demo');
  assert.equal(runCli(['--demo', '--out', demoOut], { env: { HOME: tmpDir('share-home') } }).status, 0);
  const demo = pageData(demoOut);
  for (const D of [fixture, demo]) {
    const text = harness({ D }).ctx.shareText();
    assert.equal(text, EXPECTED.replace('2026', String(D.year)));
    assert.equal(text.split(String(D.year)).join('').match(/\d/), null, 'no digits apart from the year');
    const forbidden = [
      ...Object.keys(D.machines || {}), D.label,
      ...Object.keys(D.models || {}),
      D.period.start, D.period.end, D.busiestDay && D.busiestDay.date,
    ].filter(Boolean);
    assert.ok(forbidden.length >= 4, `forbidden list is not empty: ${forbidden}`);
    for (const f of forbidden) assert.ok(!text.toLowerCase().includes(String(f).toLowerCase()), `share text contains "${f}"`);
  }
  assert.deepEqual(Object.keys(demo.machines), ['laptop', 'desktop'], 'demo labels were checked');
});

test('intent URL encodes the text so X reads it back unchanged', () => {
  const { ctx } = harness();
  const url = ctx.intentUrl(ctx.shareText());
  assert.equal(url, 'https://x.com/intent/post?text=My%202026%20in%20AI.%20Make%20yours%3A%20npx%20%40sconey%2Ftokenwrapped%20github.com%2FSconeyz%2Ftokenwrapped');
  const u = new URL(url);
  assert.equal(u.origin, 'https://x.com');
  assert.equal(u.pathname, '/intent/post');
  assert.deepEqual([...u.searchParams.keys()], ['text']);
  assert.equal(u.searchParams.get('text'), EXPECTED);
  // Characters that would break a query string survive the round trip.
  const odd = 'a&b=c #d?e/f+g%h é';
  assert.equal(new URL(ctx.intentUrl(odd)).searchParams.get('text'), odd);
});

test('path (a): on a touch device, a share sheet that takes files gets the card and the text, inside the click', async () => {
  const nav = sharingNavigator();
  const h = harness({ navigator: nav, pointer: 'coarse' });
  h.ctx.shareCard('dark');
  // share() is called before shareCard returns, so the click's user activation still holds.
  assert.equal(nav.log.share.length, 1, 'share called synchronously');
  const data = nav.log.share[0];
  assert.deepEqual(Object.keys(data).sort(), ['files', 'text']);
  assert.equal(data.text, EXPECTED);
  assert.equal(data.files.length, 1);
  const file = data.files[0];
  assert.ok(file instanceof File);
  assert.equal(file.name, 'tokenwrapped-2026-dark.png');
  assert.equal(file.type, 'image/png');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), Buffer.from(await h.blob.arrayBuffer()), 'the rendered PNG');
  assert.equal(nav.log.canShare[0].files[0], file, 'canShare was asked about the same file');
  assert.deepEqual(h.media, ['(pointer: coarse)']);
  await settle();
  assert.deepEqual(h.calls, [['render', 'dark']], 'no download, no new tab');
  assert.equal(h.note.textContent, '');
  assert.deepEqual([h.warnings, h.errors], [[], []]);
});

test('path (b): a mouse pointer or no file share sheet saves the card, then opens X in a new tab', () => {
  const noShare = () => assert.fail('share must not be called');
  const cases = [
    // Desktop Safari / Chrome on macOS: files can be shared, but the pointer is fine.
    ['mouse, share sheet takes files', 'fine', { canShare: () => true, share: noShare }],
    ['no matchMedia, share sheet takes files', null, { canShare: () => true, share: noShare }],
    ['mouse, no Web Share', 'fine', {}],
    ['touch, no Web Share at all', 'coarse', {}],
    ['touch, canShare says no', 'coarse', { canShare: () => false, share: noShare }],
    ['touch, share but no canShare', 'coarse', { share: noShare }],
  ];
  for (const [name, pointer, navigator] of cases) {
    const h = harness({ navigator, pointer });
    h.ctx.shareCard('light');
    // All of it happens inside the click, so the new tab is not a blocked popup.
    assert.deepEqual(h.calls, [['render', 'light'], ['save', 'light'], ['open', intent(EXPECTED), '_blank', 'noopener']], name);
    assert.equal(h.note.textContent, NOTE, name);
    assert.deepEqual([h.warnings, h.errors], [[], []], name);
  }
});

test('cancelling the share sheet does nothing and shows no error', async () => {
  const nav = sharingNavigator(() => Promise.reject(new DOMException('Share canceled', 'AbortError')));
  const h = harness({ navigator: nav, pointer: 'coarse' });
  h.note.textContent = NOTE; // left over from an earlier click: cleared, not repeated
  h.ctx.shareCard('light');
  await settle();
  assert.equal(nav.log.share.length, 1);
  assert.deepEqual(h.calls, [['render', 'light']], 'no download, no new tab');
  assert.equal(h.note.textContent, '');
  assert.deepEqual([h.warnings, h.errors], [[], []]);
});

test('a share that fails for another reason falls back to saving, with a warning', async () => {
  const cases = {
    'share rejects': () => Promise.reject(new DOMException('Not allowed', 'NotAllowedError')),
    'share throws': () => { throw new TypeError('bad data'); },
  };
  for (const [name, outcome] of Object.entries(cases)) {
    const h = harness({ navigator: sharingNavigator(outcome), pointer: 'coarse' });
    h.ctx.shareCard('dark');
    await settle();
    assert.deepEqual(h.calls, [['render', 'dark'], ['save', 'dark'], ['open', intent(EXPECTED), '_blank', 'noopener']], name);
    assert.equal(h.note.textContent, NOTE, name);
    assert.equal(h.warnings.length, 1, name);
    assert.match(h.warnings[0], /sharing failed/, name);
  }
  const h = harness({ navigator: { canShare: () => { throw new TypeError('no files'); }, share() {} }, pointer: 'coarse' });
  h.ctx.shareCard('light');
  assert.deepEqual(h.calls.map((c) => c[0]), ['render', 'save', 'open']);
  assert.match(h.warnings[0], /could not check file sharing/);
});
