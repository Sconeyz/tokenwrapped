// Tokscale import overlap rule (PLAN.md): Claude Code / Codex rows only for days before
// this machine's oldest local log of that tool; rows for other tools always.
//
// Fixture graph (oldest local logs: Claude Code 2026-03-02, Codex 2026-03-06):
//   2025-12-31 claude   other year             -> ignored
//   2026-03-01 claude   before oldest Claude   -> used  (5/6/8/7 = 26, 2 replies)
//   2026-03-01 codex    before oldest Codex    -> used  (11 / 12+4 reasoning / 0 / 13 = 40, 1 reply)
//   2026-03-02 claude   on oldest Claude day   -> skipped (would add 4 million)
//   2026-03-05 opencode llama3.1:8b, local     -> used  (100 / 40+10 / 0 / 0 = 150, 3 replies)
//   2026-03-05 opencode google/gemini, hosted  -> used  (50 / 5 / 0 / 0 = 55, 1 reply)
//   2026-03-06 codex    on oldest Codex day    -> skipped (would add 21 million)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFixture, readTotals, TOKSCALE } from './helpers.mjs';
import { isLocalModel } from '../tokenwrapped.mjs';

test('Tokscale rows: backfill before oldest local log, all rows for other tools', () => {
  const { res, out } = runFixture(['--tokscale', TOKSCALE]);
  assert.equal(res.status, 0, res.stderr);
  const t = readTotals(out);
  // Local-only totals were 716 / 330 / 1500 / 19800 = 22346.
  assert.deepEqual(t.tokens, { input: 716 + 5 + 11 + 100 + 50, output: 330 + 6 + 16 + 50 + 5, cacheWrite: 1500 + 8, cacheRead: 19800 + 7 + 13, total: 22346 + 26 + 40 + 150 + 55 });
  assert.equal(t.replies, 6 + 2 + 1 + 3 + 1);
  assert.deepEqual(t.notes, { claudeOldestLog: '2026-03-02', codexOldestLog: '2026-03-06', tokscaleDaysBackfilled: 1, tokscaleRowsUsed: 4, tokscaleRowsSkippedOverlap: 2 });
  assert.deepEqual(t.days['2026-03-01'], { t: [16, 22, 8, 20], r: 3, p: 0 });
  assert.deepEqual(t.days['2026-03-02'].t, [13, 160, 1300, 14000], 'Tokscale row on the oldest local day is not added');
  assert.deepEqual(t.days['2026-03-06'].t, [700, 120, 0, 2300], 'Codex row on its oldest local day is not added');
  assert.equal(t.sources.opencode.total, 205);
  assert.equal(t.sources.opencode.viaTokscale, true);
  assert.equal(t.sources['claude-code'].total, 19226 + 26);
  assert.equal(t.sources.codex.total, 3120 + 40);
  assert.deepEqual(t.local, { tokens: 150, replies: 3 });
  assert.equal(t.models['llama3.1:8b'].tokens, 150);
  assert.equal(t.models['claude-opus-4-6'].tokens, 26);
  assert.equal(t.activeDays, 5);
  assert.equal(t.period.start, '2026-03-01');
});

test('local-model rule: bare name:tag is local; vendor prefix or "/" is hosted', () => {
  assert.equal(isLocalModel('opencode', 'llama3.1:8b'), true);
  assert.equal(isLocalModel('opencode', 'gemma3:12b'), true);
  assert.equal(isLocalModel('opencode', 'google/gemini-3.6-flash'), false);
  assert.equal(isLocalModel('opencode', 'nvidia/nemotron-3-super-120b-a12b:free'), false, 'a "/" wins over a ":tag"');
  assert.equal(isLocalModel('opencode', 'claude-sonnet-5'), false);
  assert.equal(isLocalModel('opencode', 'gemma3'), false, 'no tag, no local claim');
  assert.equal(isLocalModel('lmstudio', 'anything'), true);
  assert.equal(isLocalModel('cursor', 'gpt-5.5'), false);
});
