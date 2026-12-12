// Counting rules (PLAN.md "Counting rules") checked against hand-computed totals.
//
// Fixture contents and why each total is what it is:
//   Claude reply A: 3 lines (thinking, tool_use, text) with the same id; the last line
//     has a larger output (120 vs 100). Counted once, max per bucket: 10/120/1000/10000.
//     Also copied into a second file (sess-b): still counted once.
//   Claude reply B: model "<synthetic>" with 999999 everywhere: skipped.
//   Claude reply C: 1/20/0/500 at 02:30 UTC on Mar 4 (Mar 3, 21:30 in New York).
//   Claude reply D: 2/30/200/3000, only in sess-b.
//   Claude reply E: 3/40/300/4000, in a subagent log.
//   Codex: 2 real token events (one repeat skipped, one empty skipped).
//     Event 1: input 1000 incl. 800 cached, output 50 -> new 200 / out 50 / read 800
//     Event 2: input 2000 incl. 1500 cached, output 70 -> new 500 / out 70 / read 1500
//   Prompts: u1 (also copied into sess-b: once), u2, one Codex prompt = 3. Not counted:
//     a tool result, an isMeta message, a subagent's brief.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runFixture, readTotals, pageText, PLANTED, runCli, tmpDir, CLAUDE_DIR, CODEX_DIR } from './helpers.mjs';
import os from 'node:os';

test('exact totals from fixture logs (UTC)', () => {
  const { res, out } = runFixture();
  assert.equal(res.status, 0, res.stderr);
  const t = readTotals(out);
  assert.deepEqual(t.tokens, { input: 716, output: 330, cacheWrite: 1500, cacheRead: 19800, total: 22346 });
  assert.equal(t.replies, 6);
  assert.equal(t.prompts, 3);
  assert.equal(t.activeDays, 4);
  assert.deepEqual(t.period, { start: '2026-03-02', end: '2026-03-06' });
  assert.deepEqual(t.streaks, { longest: 3, longestStart: '2026-03-04', longestEnd: '2026-03-06', current: 3 });
  assert.deepEqual(t.busiestDay, { date: '2026-03-02', tokens: 15473 });
  const hours = new Array(24).fill(0); hours[2] = 1; hours[9] = 2; hours[10] = 2; hours[12] = 1;
  assert.deepEqual(t.hours, hours);
  assert.deepEqual(t.models, {
    'claude-opus-5-5': { tokens: 14362, replies: 2 },
    'claude-fable-5-2': { tokens: 521, replies: 1 },
    'claude-haiku-5-5': { tokens: 4343, replies: 1 },
    'gpt-5.5': { tokens: 3120, replies: 2 },
  });
  assert.deepEqual(t.tools, { Bash: 1, 'MCP tools': 1, Read: 1, exec_command: 1, web_search: 1, apply_patch: 1 });
  assert.equal(t.sources['claude-code'].total, 19226);
  assert.equal(t.sources['claude-code'].replies, 4);
  assert.equal(t.sources.codex.total, 3120);
  assert.equal(t.sources.codex.replies, 2);
  assert.deepEqual(t.days['2026-03-02'], { t: [13, 160, 1300, 14000], r: 2, p: 1 });
  assert.deepEqual(t.days['2026-03-06'], { t: [700, 120, 0, 2300], r: 2, p: 1 });
  assert.equal(t.local, null);
  assert.deepEqual(t.notes, { claudeOldestLog: '2026-03-02', codexOldestLog: '2026-03-06', tokscaleDaysBackfilled: 0 });
  assert.match(res.stderr, /1 log lines were not valid JSON/);
});

test('days and hours use local time (America/New_York)', () => {
  const { res, out } = runFixture([], { tz: 'America/New_York' });
  assert.equal(res.status, 0, res.stderr);
  const t = readTotals(out);
  assert.ok(t.days['2026-03-03'], 'reply at 02:30 UTC Mar 4 is Mar 3 in New York');
  assert.equal(t.days['2026-03-04'], undefined);
  assert.equal(t.hours[21], 1);
  assert.equal(t.hours[4], 2, 'Codex events at 09:00 UTC are 04:00 EST');
  assert.equal(t.hours[5], 2, 'Claude A and E at 10:00 UTC are 05:00 EST');
  assert.equal(t.tokens.total, 22346, 'time zone changes days, never totals');
});

test('no planted secret, path, username or hostname in any output', () => {
  const { res, out } = runFixture();
  assert.equal(res.status, 0, res.stderr);
  const json = fs.readFileSync(path.join(out, 'wrapped-fixture.json'), 'utf8');
  const html = pageText(out);
  for (const s of [...PLANTED, os.homedir()]) {
    assert.ok(!json.includes(s), `totals file contains "${s}"`);
    assert.ok(!html.includes(s), `page contains "${s}"`);
    assert.ok(!res.stdout.includes(s), `printed summary contains "${s}"`);
  }
  // Username and hostname as whole words (a short username can sit inside an
  // ordinary word, e.g. a name inside "formatting").
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const s of [os.userInfo().username, os.hostname(), os.hostname().split('.')[0]].filter((x) => x && x.length >= 3)) {
    const word = new RegExp(`(^|[^A-Za-z0-9])${esc(s)}([^A-Za-z0-9]|$)`, 'i');
    for (const [name, text] of [['totals file', json], ['page', html], ['printed summary', res.stdout]]) {
      assert.ok(!word.test(text), `${name} contains the username or hostname`);
    }
  }
  // Positive control: the check really looks at the content.
  assert.ok(json.includes('claude-opus-5-5') && html.includes('claude-opus-5-5'));
});

test('totals file keys are exactly the allowed set', () => {
  const { out } = runFixture();
  const t = readTotals(out);
  assert.deepEqual(Object.keys(t).sort(), [
    'activeDays', 'busiestDay', 'days', 'generated', 'hours', 'hoursKnown', 'label', 'local', 'machines',
    'models', 'notes', 'period', 'prompts', 'replies', 'schema', 'sources', 'streaks', 'tokens', 'tools', 'year',
  ]);
});

test('default label is "this-machine", never the hostname', () => {
  const out = tmpDir('label');
  const res = runCli(['--claude-dir', CLAUDE_DIR, '--codex-dir', CODEX_DIR, '--out', out, '--year', '2026']);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(fs.existsSync(path.join(out, 'wrapped-this-machine.json')));
  assert.deepEqual(fs.readdirSync(out).sort(), ['wrapped-this-machine.json', 'wrapped.html']);
});

test('a label that could escape the output folder is refused', () => {
  const res = runCli(['--label', '../evil', '--claude-dir', CLAUDE_DIR, '--codex-dir', CODEX_DIR, '--out', tmpDir('x')]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /--label may only use/);
});

test('other years are left out', () => {
  const { res, out } = runFixture(['--year', '2025']);
  // runFixture passes --year 2026 first; the later --year 2025 wins.
  assert.equal(res.status, 0, res.stderr);
  const t = readTotals(out);
  assert.equal(t.tokens.total, 0);
  assert.equal(t.period, null);
  assert.match(res.stdout, /No usage found for 2025/);
});

test('merge combines machines and refuses duplicate labels', () => {
  const a = runFixture(['--label', 'alpha']);
  const b = runFixture(['--label', 'beta']);
  const out = tmpDir('merge');
  const res = runCli(['merge', path.join(a.out, 'wrapped-alpha.json'), path.join(b.out, 'wrapped-beta.json'), '--out', out]);
  assert.equal(res.status, 0, res.stderr);
  const html = pageText(out);
  const data = JSON.parse(html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.tokens.total, 2 * 22346);
  assert.equal(data.replies, 12);
  assert.equal(data.activeDays, 4);
  assert.deepEqual(Object.keys(data.machines), ['alpha', 'beta']);
  assert.equal(data.days['2026-03-02'].r, 4);

  const dup = runCli(['merge', path.join(a.out, 'wrapped-alpha.json'), path.join(a.out, 'wrapped-alpha.json'), '--out', tmpDir('dup')]);
  assert.notEqual(dup.status, 0);
  assert.match(dup.stderr, /share the label/);
});

test('page is self-contained and locked down', () => {
  const { out } = runFixture();
  const html = pageText(out);
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-/);
  assert.ok(!/__DATA__|__FONTS__|__CSP__/.test(html), 'placeholders filled');
  const urls = html.match(/https?:\/\/[^\s"')]+/g) || [];
  // The SVG namespace is a name, not a request. The repo link and the X post link are
  // only followed if the reader clicks; nothing prefetches them (checked below).
  assert.deepEqual([...new Set(urls)].sort(), ['http://www.w3.org/2000/svg', 'https://github.com/Sconeyz/tokenwrapped', 'https://x.com/intent/post?text=']);
  assert.match(html, /<a href="https:\/\/github\.com\/Sconeyz\/tokenwrapped" rel="noopener noreferrer"/);
  assert.match(html, /<meta http-equiv="x-dns-prefetch-control" content="off">/);
  assert.ok(!/prefetch"|preload"|preconnect"|prerender"/.test(html.replace('x-dns-prefetch-control', '')), 'no resource hints');
  assert.ok(!/cache read|cache-read|cacheRead|cache write/i.test(html.replace(/<script type="application\/json" id="data">[\s\S]*?<\/script>/, '')), 'no cache wording on the page');
  assert.equal((fs.readFileSync(path.join(out, 'wrapped.html'), 'utf8').match(/@font-face/g) || []).length, 3);
});
