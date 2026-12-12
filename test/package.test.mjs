// The npm package is scoped (@sconey/tokenwrapped) because npm refused the plain name
// "tokenwrapped" as too similar to an existing package. The command it installs is still
// "tokenwrapped". Every run command a user can copy must use the scoped name, or `npx`
// would fetch someone else's package (or nothing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, runCli } from './helpers.mjs';

const PKG = '@sconey/tokenwrapped';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('package.json: scoped public package, command still "tokenwrapped"', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, PKG);
  assert.deepEqual(pkg.publishConfig, { access: 'public' });
  assert.deepEqual(pkg.bin, { tokenwrapped: 'tokenwrapped.mjs' });
});

// Every `npx <something>` in the files users read, and in the page template.
function npxTargets(text) {
  return [...text.matchAll(/npx\s+([^\s`'"<]+)/g)].map((m) => m[1]);
}

test('every npx command in the README, skill.md, template and --help uses the scoped name', () => {
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr);
  const sources = {
    'README.md': read('README.md'),
    'skill.md': read('skill.md'),
    'template/wrapped.html': read('template/wrapped.html'),
    '--help': help.stdout,
  };
  for (const [name, text] of Object.entries(sources)) {
    const targets = npxTargets(text);
    assert.ok(targets.length > 0, `${name} has no npx command`);
    for (const t of targets) {
      assert.ok(t === PKG || t === `${PKG}@1`, `${name}: "npx ${t}" should be "npx ${PKG}"`);
    }
  }
});

test('the card and the last slide show the scoped command', () => {
  const html = read('template/wrapped.html');
  assert.ok(html.includes(`'MAKE YOURS: npx ${PKG}'`), 'card line');
  assert.ok(html.includes(`<span class="mono">npx ${PKG}</span>`), 'last-slide credit');
});
