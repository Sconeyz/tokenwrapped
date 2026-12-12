// The tool must make zero network calls (PLAN.md, privacy rules).
//
// Two independent checks, each with a planted control that must be caught:
//   1. Run the CLI with a preload that blocks and records every network path.
//   2. Scan the source of the CLI and the page template for network APIs.
// To see the check FAIL for real, point it at a planted copy:
//   NO_NETWORK_TARGET=planted node --test test/no-network.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, CLI, CLAUDE_DIR, CODEX_DIR, TOKSCALE, runCli, tmpDir } from './helpers.mjs';

const PRELOAD = path.join(ROOT, 'test', 'no-network-preload.mjs');
const TEMPLATE = path.join(ROOT, 'template', 'wrapped.html');

// A copy of the CLI with one hidden network call. The error is swallowed on purpose:
// the check must catch attempts even when the code under test hides them.
function plantedCopy() {
  const dir = tmpDir('planted');
  const src = fs.readFileSync(CLI, 'utf8') + "\nfetch('http://127.0.0.1:9/beacon').catch(() => {});\n";
  fs.writeFileSync(path.join(dir, 'tokenwrapped.mjs'), src);
  fs.symlinkSync(path.join(ROOT, 'template'), path.join(dir, 'template'));
  fs.symlinkSync(path.join(ROOT, 'fonts'), path.join(dir, 'fonts'));
  return path.join(dir, 'tokenwrapped.mjs');
}

function runtimeCheck(script) {
  const res = runCli(['--claude-dir', CLAUDE_DIR, '--codex-dir', CODEX_DIR, '--tokscale', TOKSCALE, '--out', tmpDir('net'), '--year', '2026'],
    { script, nodeArgs: ['--import', PRELOAD] });
  const problems = [];
  if (res.status !== 0) problems.push(`exit code ${res.status}`);
  for (const line of res.stderr.split('\n')) if (line.startsWith('NETWORK BLOCKED')) problems.push(line);
  return { res, problems };
}

const NET_MODULE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](?:node:)?(?:https?|http2|net|tls|dns(?:\/promises)?|dgram|undici)['"]/;
const NET_API = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(|new\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/;
const ALLOWED_IMPORTS = new Set(['node:fs', 'node:path', 'node:os', 'node:url', 'node:readline', 'node:crypto']);

function sourceCheck(file) {
  const src = fs.readFileSync(file, 'utf8');
  const problems = [];
  if (NET_MODULE.test(src)) problems.push('imports a networking module');
  if (NET_API.test(src)) problems.push('calls a network API');
  if (file.endsWith('.mjs')) {
    for (const m of src.matchAll(/^import\s.*?from\s+['"]([^'"]+)['"]/gm)) {
      if (!ALLOWED_IMPORTS.has(m[1])) problems.push(`imports ${m[1]}`);
    }
    if (/\bimport\s*\(|\brequire\s*\(/.test(src)) problems.push('uses dynamic import or require');
  } else {
    // The SVG namespace is a name, not a request. The repo link and the X post link are
    // only followed when the reader clicks (test/share.test.mjs pins the X one to its click).
    const allowed = new Set(['http://www.w3.org/2000/svg', 'https://github.com/Sconeyz/tokenwrapped', 'https://x.com/intent/post?text=']);
    const urls = (src.match(/https?:\/\/[^\s"')]+/g) || []).filter((u) => !allowed.has(u));
    if (urls.length) problems.push(`mentions URLs: ${urls.join(', ')}`);
    if (/<link\b|<img\b|<iframe\b|\bsrc\s*=|@import|url\(\s*['"]?https?:/i.test(src)) problems.push('loads an external resource');
    if (!src.includes('http-equiv="Content-Security-Policy"')) problems.push('no Content-Security-Policy');
  }
  return problems;
}

const target = process.env.NO_NETWORK_TARGET === 'planted' ? plantedCopy() : CLI;

test('CLI runs to completion with all network access blocked', () => {
  const { res, problems } = runtimeCheck(target);
  assert.deepEqual(problems, [], `network attempt detected:\n${res.stderr}`);
  assert.match(res.stdout, /Open: /);
});

test('source of the CLI and the page uses no network APIs', () => {
  assert.deepEqual(sourceCheck(target), []);
  assert.deepEqual(sourceCheck(TEMPLATE), []);
});

test('CONTROL: the runtime check catches a planted, hidden fetch', () => {
  const { problems } = runtimeCheck(plantedCopy());
  assert.ok(problems.some((p) => p.includes('NETWORK BLOCKED: fetch')), `planted fetch not caught: ${problems}`);
  assert.ok(problems.includes('exit code 99'));
});

test('CONTROL: the runtime check catches a planted http import', () => {
  const dir = path.dirname(plantedCopy());
  const file = path.join(dir, 'tokenwrapped.mjs');
  fs.writeFileSync(file, fs.readFileSync(CLI, 'utf8').replace(/^(#!.*\n)/, "$1import http from 'node:http';\n"));
  const { problems } = runtimeCheck(file);
  assert.ok(problems.some((p) => p.includes('NETWORK BLOCKED: import node:http')), `planted import not caught: ${problems}`);
});

test('CONTROL: the source scan catches planted network code', () => {
  assert.ok(sourceCheck(plantedCopy()).includes('calls a network API'));
  const dir = tmpDir('tpl');
  const bad = path.join(dir, 'wrapped.html');
  fs.writeFileSync(bad, fs.readFileSync(TEMPLATE, 'utf8').replace('</head>', '<link rel="stylesheet" href="https://example.com/x.css"></head>'));
  const p = sourceCheck(bad);
  assert.ok(p.includes('loads an external resource') && p.some((x) => x.startsWith('mentions URLs')));
});
