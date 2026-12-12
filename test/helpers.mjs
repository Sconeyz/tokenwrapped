// Shared test helpers. No dependencies.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = path.join(ROOT, 'tokenwrapped.mjs');
export const FIX = path.join(ROOT, 'test', 'fixtures');
export const CLAUDE_DIR = path.join(FIX, 'claude', 'projects');
export const CODEX_DIR = path.join(FIX, 'codex', 'sessions');
export const TOKSCALE = path.join(FIX, 'tokscale-graph.json');

// Every secret planted in the fixtures. None may reach any output file.
export const PLANTED = [
  'planted-user-zz9', 'secret-folder-qq7', 'planted-branch-kk3', 'planted-slug-sl1',
  'PLANTED_PROMPT_TEXT_mm2', 'PLANTED_THINKING_tt6', 'PLANTED_REPLY_TEXT_xx1',
  'planted-tool-input-pp4', 'PLANTED_TOOLRESULT_tr8', 'planted-server-ss8', 'read_secret',
  'PLANTED_META_mt1', 'PLANTED_TITLE_ct3', 'PLANTED_LASTPROMPT_lp5', 'PLANTED_SUBAGENT_BRIEF_sb2',
  'agent-planted-ag7', 'sess-a', 'sess-b', 'other-proj',
  'PLANTED_CODEX_PROMPT_cp9', 'planted-codex-arg-ca2', 'codex-patch-file-rr5',
  'PLANTED_PATCH_CONTENT_pc4', 'PLANTED_SEARCH_sq3', 'rollout-planted-rp6',
];

export function tmpDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `tokenwrapped-${name}-`));
}

// Runs the CLI as a separate process with a fixed clock and time zone.
export function runCli(args, { tz = 'UTC', script = CLI, nodeArgs = [], today = '2026-03-07', env = {}, cwd } = {}) {
  const res = spawnSync(process.execPath, [...nodeArgs, script, ...args], {
    encoding: 'utf8',
    cwd,
    env: { ...process.env, TZ: tz, TOKENWRAPPED_TODAY: today, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', ...env },
    timeout: 60_000,
  });
  return res;
}

export function runFixture(extra = [], opts = {}) {
  const out = tmpDir('out');
  const res = runCli(['--claude-dir', CLAUDE_DIR, '--codex-dir', CODEX_DIR, '--out', out, '--year', '2026', '--label', 'fixture', ...extra], opts);
  return { res, out };
}

export function readTotals(out, label = 'fixture') {
  return JSON.parse(fs.readFileSync(path.join(out, `wrapped-${label}.json`), 'utf8'));
}

// The page with the embedded font data removed (base64 could contain any short
// string by chance, so text searches skip it).
export function pageText(out, name = 'wrapped.html') {
  return fs.readFileSync(path.join(out, name), 'utf8').replace(/base64,[A-Za-z0-9+/=]+/g, 'base64,<font>');
}

// The JSON data block embedded in a generated page.
export function pageData(out) {
  return JSON.parse(pageText(out).match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/)[1]);
}
