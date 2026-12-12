// Log folders are found from the home folder with os.homedir() and path.join, so the
// same code works on macOS, Linux and Windows. This runs the CLI with no --claude-dir
// or --codex-dir against a made-up home folder that holds copies of the fixture logs.
// os.homedir() reads HOME on macOS/Linux and USERPROFILE on Windows; both are set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runCli, readTotals, tmpDir, CLAUDE_DIR, CODEX_DIR } from './helpers.mjs';

function fixtureHome() {
  const home = tmpDir('home');
  fs.cpSync(CLAUDE_DIR, path.join(home, '.claude', 'projects'), { recursive: true });
  fs.cpSync(CODEX_DIR, path.join(home, '.codex', 'sessions'), { recursive: true });
  return home;
}
const homeEnv = (home) => ({ HOME: home, USERPROFILE: home });

test('default log folders are found under the home folder', () => {
  const home = fixtureHome();
  const out = tmpDir('out');
  const res = runCli(['--out', out, '--year', '2026', '--label', 'fixture'], { env: homeEnv(home) });
  assert.equal(res.status, 0, res.stderr);
  const t = readTotals(out);
  // Same totals as the explicit-folder run in counting.test.mjs: both tools were found.
  assert.equal(t.tokens.total, 22346);
  assert.equal(t.sources['claude-code'].total, 19226);
  assert.equal(t.sources.codex.total, 3120);
  // The printed path to the page never shows the home folder.
  assert.ok(!res.stdout.includes(home), res.stdout);
});

test('CLAUDE_CONFIG_DIR and CODEX_HOME override the home folder', () => {
  const home = fixtureHome();
  const moved = tmpDir('moved');
  fs.renameSync(path.join(home, '.claude'), path.join(moved, 'claude-config'));
  fs.renameSync(path.join(home, '.codex'), path.join(moved, 'codex-home'));
  const out = tmpDir('out');
  const res = runCli(['--out', out, '--year', '2026', '--label', 'fixture'], {
    env: { ...homeEnv(home), CLAUDE_CONFIG_DIR: path.join(moved, 'claude-config'), CODEX_HOME: path.join(moved, 'codex-home') },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(readTotals(out).tokens.total, 22346);
});

test('CONTROL: an empty home folder finds nothing and says so', () => {
  const out = tmpDir('out');
  const res = runCli(['--out', out, '--year', '2026', '--label', 'fixture'], { env: homeEnv(tmpDir('empty-home')) });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stderr, /no Claude Code or Codex logs found/);
  assert.equal(readTotals(out).tokens.total, 0);
});
