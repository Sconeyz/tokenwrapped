// --demo: sample data for previews and README images. It must read no logs, make no
// network calls, give the same output on every run, and be clearly marked as sample.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, CLI, runCli, tmpDir, pageText, pageData } from './helpers.mjs';
import { spawn } from 'node:child_process';
import { VERSION } from '../tokenwrapped.mjs';

const PRELOAD = path.join(ROOT, 'test', 'no-network-preload.mjs');

// An empty home folder plus log-folder overrides that point at nothing: if the demo
// tried to read logs it would find none, and it must not even look.
const isolated = () => ({ HOME: tmpDir('demo-home'), USERPROFILE: tmpDir('demo-home') });

test('demo output is identical on every run, whatever the date', () => {
  const a = tmpDir('demo-a'); const b = tmpDir('demo-b');
  const r1 = runCli(['--demo', '--out', a], { env: isolated(), today: '2026-03-07', tz: 'UTC' });
  const r2 = runCli(['--demo', '--out', b], { env: isolated(), today: '2031-08-19', tz: 'Asia/Tokyo' });
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(fs.readFileSync(path.join(a, 'wrapped.html'), 'utf8'), fs.readFileSync(path.join(b, 'wrapped.html'), 'utf8'));
  const summary = (out) => out.replace(/^Open: .*$/m, '');
  assert.equal(summary(r1.stdout), summary(r2.stdout));
  // Only the page is written: no totals file that could be mixed into a real merge.
  assert.deepEqual(fs.readdirSync(a), ['wrapped.html']);
});

test('demo data is believable and marked as sample', () => {
  const out = tmpDir('demo');
  const res = runCli(['--demo', '--out', out], { env: isolated() });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Sample data \(--demo\)\. No logs were read\./);
  const d = pageData(out);
  assert.equal(d.demo, true);
  assert.equal(d.label, 'demo');
  assert.deepEqual(Object.keys(d.machines), ['laptop', 'desktop']);
  assert.ok(d.tokens.total > 1e9 && d.tokens.total < 5e9, `total ${d.tokens.total}`);
  assert.ok(d.activeDays > 150 && d.activeDays < 300);
  assert.equal(d.streaks.longest, 58);
  assert.equal(d.streaks.current, 58);
  assert.ok(d.local && d.local.tokens > 0);
  const tokensSum = d.tokens.input + d.tokens.output + d.tokens.cacheWrite + d.tokens.cacheRead;
  assert.equal(tokensSum, d.tokens.total);
  const html = pageText(out);
  assert.match(html, /SAMPLE DATA\. NOT REAL USAGE\./);
  assert.match(html, /SAMPLE DATA'/, 'the card is labelled too');
});

test('demo makes no network calls', () => {
  const res = runCli(['--demo', '--out', tmpDir('demo-net')], { env: isolated(), nodeArgs: ['--import', PRELOAD] });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!res.stderr.includes('NETWORK BLOCKED'), res.stderr);
});

test('demo never overwrites a real page: its default folder is ./tokenwrapped-demo', () => {
  const cwd = tmpDir('demo-cwd');
  fs.mkdirSync(path.join(cwd, 'tokenwrapped'));
  fs.writeFileSync(path.join(cwd, 'tokenwrapped', 'wrapped.html'), 'REAL PAGE');
  const res = runCli(['--demo'], { env: isolated(), cwd });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(fs.readFileSync(path.join(cwd, 'tokenwrapped', 'wrapped.html'), 'utf8'), 'REAL PAGE');
  assert.ok(fs.existsSync(path.join(cwd, 'tokenwrapped-demo', 'wrapped.html')));
  assert.match(res.stdout, /Open: \.\/tokenwrapped-demo\/wrapped\.html/);
});

test('demo page holds no username, hostname or home path', () => {
  const out = tmpDir('demo-priv');
  runCli(['--demo', '--out', out], { env: isolated() });
  const html = pageText(out);
  assert.ok(!html.includes(os.homedir()));
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const s of [os.userInfo().username, os.hostname().split('.')[0]].filter((x) => x && x.length >= 3)) {
    assert.ok(!new RegExp(`(^|[^A-Za-z0-9])${esc(s)}([^A-Za-z0-9]|$)`, 'i').test(html), 'page contains the username or hostname');
  }
});

test('--version matches package.json', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(VERSION, pkg.version);
  const res = runCli(['--version']);
  assert.equal(res.stdout.trim(), pkg.version);
});

test('a reader that closes the pipe early does not crash it', async () => {
  const out = tmpDir('demo-pipe');
  const child = spawn(process.execPath, [CLI, '--demo', '--out', out], { env: { ...process.env, ...isolated() } });
  child.stdout.destroy(); // like `| head -0`
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0, stderr);
  assert.ok(!/EPIPE|Unhandled/.test(stderr), stderr);
  assert.ok(fs.existsSync(path.join(out, 'wrapped.html')));
});
