#!/usr/bin/env node
// tokenwrapped: a year in review for your AI usage, built from local logs.
//
// Privacy contract (see PLAN.md):
//   - No network. This file imports only node:fs, node:path, node:os, node:url,
//     node:readline and node:crypto. A test enforces this.
//   - Field allowlist. Each log line is parsed, then ONLY these fields are picked:
//       Claude Code: type, timestamp, isSidechain, isMeta, isCompactSummary, uuid,
//                    requestId, message.id, message.model, message.usage (4 numbers),
//                    message.content[].type / .id / .name (tool calls), and whether
//                    message.content is a string (typed prompt). Never the text.
//       Codex:       type, timestamp, payload.type, payload.model,
//                    payload.name (tool calls), payload.info token numbers.
//     Never cwd, gitBranch, message text, tool inputs, file paths or names.
//   - Output holds counts, dates, model names and tool names only.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = 'tokenwrapped/1';
// Kept in step with package.json by a test (reading package.json at run time would
// break when the file is copied on its own).
export const VERSION = '1.0.0';
const BUCKETS = ['input', 'output', 'cacheWrite', 'cacheRead'];

// ---------- small helpers ----------

const warnings = [];
function warn(msg) {
  warnings.push(msg);
  process.stderr.write(`tokenwrapped: warning: ${msg}\n`);
}
function fail(msg) {
  process.stderr.write(`tokenwrapped: error: ${msg}\n`);
  process.exit(1);
}
const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const pad = (n) => String(n).padStart(2, '0');

// Local calendar date and hour for a UTC ISO timestamp (respects the TZ setting).
export function localParts(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    hour: d.getHours(),
  };
}

function todayLocal() {
  // TOKENWRAPPED_TODAY exists only so tests get a fixed "today" for the current streak.
  const fixed = process.env.TOKENWRAPPED_TODAY;
  if (fixed) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fixed)) fail('TOKENWRAPPED_TODAY must be YYYY-MM-DD');
    return fixed;
  }
  return localParts(new Date().toISOString()).date;
}

function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

// Tool names are shown on the page. Built-in names (Bash, Read, shell...) are product
// names and safe. MCP tool names carry a user-chosen server name, so they are grouped.
// Anything odd-looking is grouped too, so a strange name can never leak text.
export function cleanToolName(name) {
  if (typeof name !== 'string' || !name) return null;
  if (name.startsWith('mcp__')) return 'MCP tools';
  if (/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)) return name;
  return 'Other tools';
}

// Model names come from the logs' model field. Keep them only if they look like a
// model id, so the field can never carry text.
function cleanModelName(name) {
  if (typeof name !== 'string' || !name) return 'unknown';
  if (/^[A-Za-z0-9][A-Za-z0-9._:/\[\]-]{0,79}$/.test(name)) return name;
  return 'unknown';
}

async function* jsonlFiles(dir) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code !== 'ENOENT') warn(`could not list a log folder (${err.code})`);
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* jsonlFiles(p);
    else if (e.isFile() && e.name.endsWith('.jsonl')) yield p;
  }
}

async function* lines(file) {
  const rl = readline.createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) if (line) yield line;
}

function parse(line, stats) {
  try {
    const r = JSON.parse(line);
    return r && typeof r === 'object' ? r : null;
  } catch {
    stats.badLines++;
    return null;
  }
}

// ---------- Claude Code ----------

// Claude Code writes one line per content block of a reply, and repeats the reply's
// usage on every line. The same reply can also be copied into another file (resumed
// sessions, subagents). So replies are keyed by message.id + requestId across ALL
// files, and each bucket takes the max seen (order-independent; covers any line
// written mid-stream with partial counts).
export async function scanClaude(dir, year) {
  const replies = new Map(); // key -> {date, hour, model, u:[4]}
  const prompts = new Map(); // uuid -> date
  const toolUses = new Map(); // tool_use id -> {date, name}
  const stats = { files: 0, badLines: 0, unreadable: 0, noRequestId: 0, oldest: null };
  const wanted = /"type":\s*"(assistant|user)"/;

  for await (const file of jsonlFiles(dir)) {
    stats.files++;
    try {
      for await (const line of lines(file)) {
        if (!wanted.test(line)) continue; // fast skip of other record types
        const r = parse(line, stats);
        if (!r || typeof r.timestamp !== 'string') continue;
        const lp = localParts(r.timestamp);
        if (!lp) continue;
        if (!stats.oldest || lp.date < stats.oldest) stats.oldest = lp.date;
        if (!lp.date.startsWith(year)) continue;
        const m = r.message && typeof r.message === 'object' ? r.message : null;
        if (!m) continue;

        if (r.type === 'assistant' && m.usage && typeof m.usage === 'object') {
          if (m.model === '<synthetic>') continue; // not a real model call
          if (typeof m.id !== 'string') continue;
          if (typeof r.requestId !== 'string') stats.noRequestId++;
          const key = `${m.id}|${r.requestId ?? ''}`;
          const u = [
            num(m.usage.input_tokens),
            num(m.usage.output_tokens),
            num(m.usage.cache_creation_input_tokens),
            num(m.usage.cache_read_input_tokens),
          ];
          const prev = replies.get(key);
          if (!prev) {
            replies.set(key, { ...lp, ts: r.timestamp, model: cleanModelName(m.model), u });
          } else {
            for (let i = 0; i < 4; i++) prev.u[i] = Math.max(prev.u[i], u[i]);
            if (r.timestamp < prev.ts) Object.assign(prev, lp, { ts: r.timestamp });
          }
          if (Array.isArray(m.content)) {
            for (const b of m.content) {
              if (b && b.type === 'tool_use' && typeof b.id === 'string' && !toolUses.has(b.id)) {
                const name = cleanToolName(b.name);
                if (name) toolUses.set(b.id, { date: lp.date, name });
              }
            }
          }
        } else if (r.type === 'user' && typeof m.content === 'string') {
          // A typed prompt: plain string content, written by the person (not a
          // subagent's brief, not an injected meta/summary message). Text is not read.
          if (r.isSidechain || r.isMeta || r.isCompactSummary) continue;
          const id = typeof r.uuid === 'string' ? r.uuid : null;
          if (id && !prompts.has(id)) prompts.set(id, lp.date);
        }
      }
    } catch (err) {
      stats.unreadable++;
      warn(`skipped an unreadable Claude Code log file (${err.code || err.name})`);
    }
  }
  if (stats.noRequestId) warn(`${stats.noRequestId} Claude Code replies had no requestId; de-duplicated by message id only`);
  return { replies, prompts, toolUses, stats };
}

// ---------- Codex ----------

// Codex logs one token_count event per model call, with this call's usage
// (last_token_usage) and the running session total. An event that repeats the
// previous total is a duplicate and is skipped. Codex's input_tokens INCLUDES the
// cached tokens, so new input = input - cached. Its output_tokens already includes
// reasoning, which matches Claude Code (output includes thinking), so it stays as is.
export async function scanCodex(dir, year) {
  const calls = []; // {date, hour, model, u:[4]}
  const prompts = [];
  const tools = [];
  const stats = { files: 0, badLines: 0, unreadable: 0, repeats: 0, oldest: null };

  for await (const file of jsonlFiles(dir)) {
    stats.files++;
    let model = 'unknown';
    let prevTotal = null;
    try {
      for await (const line of lines(file)) {
        const r = parse(line, stats);
        if (!r || typeof r.timestamp !== 'string') continue;
        const p = r.payload && typeof r.payload === 'object' ? r.payload : {};
        if (r.type === 'turn_context' && typeof p.model === 'string') {
          model = cleanModelName(p.model);
          continue;
        }
        const lp = localParts(r.timestamp);
        if (!lp) continue;
        if (r.type === 'event_msg' && p.type === 'token_count' && p.info && p.info.last_token_usage) {
          const t = p.info.total_token_usage || {};
          const totalKey = [t.input_tokens, t.cached_input_tokens, t.output_tokens, t.reasoning_output_tokens].join(',');
          if (totalKey === prevTotal) { stats.repeats++; continue; }
          prevTotal = totalKey;
          if (!stats.oldest || lp.date < stats.oldest) stats.oldest = lp.date;
          if (!lp.date.startsWith(year)) continue;
          const l = p.info.last_token_usage;
          const cached = num(l.cached_input_tokens);
          calls.push({ ...lp, model, u: [Math.max(0, num(l.input_tokens) - cached), num(l.output_tokens), 0, cached] });
        } else if (r.type === 'event_msg' && p.type === 'user_message') {
          if (lp.date.startsWith(year)) prompts.push(lp.date);
        } else if (r.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call')) {
          const name = cleanToolName(p.name);
          if (name && lp.date.startsWith(year)) tools.push({ date: lp.date, name });
        } else if (r.type === 'response_item' && p.type === 'web_search_call') {
          if (lp.date.startsWith(year)) tools.push({ date: lp.date, name: 'web_search' });
        }
      }
    } catch (err) {
      stats.unreadable++;
      warn(`skipped an unreadable Codex log file (${err.code || err.name})`);
    }
  }
  return { calls, prompts, tools, stats };
}

// ---------- Tokscale import ----------

const LOCAL_CLIENTS = new Set(['lmstudio', 'unsloth']);
const HOSTED_PREFIXES = ['claude', 'gpt', 'gemini', 'o1', 'o3', 'o4', 'grok', 'mistral-large'];

// Hosted models carry a vendor prefix or a "/" (OpenRouter-style ids); bare
// name:tag ids like "llama3.1:8b" are local Ollama pulls, whichever tool ran them.
export function isLocalModel(client, model) {
  if (LOCAL_CLIENTS.has(client)) return true;
  const m = String(model).toLowerCase();
  const hostedLooking = m.includes('/') || HOSTED_PREFIXES.some((p) => m.startsWith(p));
  return !hostedLooking && m.includes(':');
}

const SOURCE_OF_CLIENT = { claude: 'claude-code', codex: 'codex' };

// Rows from Tokscale for Claude Code / Codex are used only for days BEFORE this
// machine's oldest local log of that tool (history the logs no longer hold); all
// later days come from the logs directly, so nothing is counted twice.
export function readTokscale(file, year, oldestLocal) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    fail(`could not read the Tokscale file (${err.code || err.name}). Expected the JSON written by \`tokscale graph --output <file>\`.`);
  }
  if (!data || !Array.isArray(data.contributions)) {
    fail('the Tokscale file has no "contributions" list. Expected the JSON written by `tokscale graph --output <file>`.');
  }
  const rows = [];
  let skippedOverlap = 0;
  for (const day of data.contributions) {
    if (!day || typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue;
    if (!day.date.startsWith(year)) continue;
    for (const c of Array.isArray(day.clients) ? day.clients : []) {
      if (!c || typeof c.client !== 'string') continue;
      const client = c.client.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'unknown';
      const source = SOURCE_OF_CLIENT[client];
      if (source) {
        const oldest = oldestLocal[source];
        if (oldest && day.date >= oldest) { skippedOverlap++; continue; }
      }
      const t = c.tokens || {};
      rows.push({
        date: day.date,
        source: source || client,
        viaTokscale: true,
        model: cleanModelName(c.modelId),
        local: !source && isLocalModel(client, c.modelId),
        replies: num(c.messages),
        // Tokscale splits reasoning out of output; fold it back so "output" means
        // everything the model generated, as for Claude Code and Codex.
        u: [num(t.input), num(t.output) + num(t.reasoning), num(t.cacheWrite), num(t.cacheRead)],
      });
    }
  }
  return { rows, skippedOverlap };
}

// ---------- aggregation ----------

function emptyTotals() {
  return { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0 };
}
function addU(t, u) {
  BUCKETS.forEach((b, i) => { t[b] += u[i]; });
  t.total += u[0] + u[1] + u[2] + u[3];
}

export function streaks(activeDates, today) {
  const set = new Set(activeDates);
  const sorted = [...set].sort();
  let longest = 0; let longestStart = null; let longestEnd = null;
  let run = 0; let runStart = null; let prev = null;
  for (const d of sorted) {
    if (prev && addDays(prev, 1) === d) run++;
    else { run = 1; runStart = d; }
    if (run > longest) { longest = run; longestStart = runStart; longestEnd = d; }
    prev = d;
  }
  // Current streak counts back from today; if today has no activity yet, from yesterday.
  let current = 0;
  let cursor = set.has(today) ? today : addDays(today, -1);
  while (set.has(cursor)) { current++; cursor = addDays(cursor, -1); }
  return { longest, longestStart, longestEnd, current };
}

// Turns flat events into the totals file. Every event: {date, source, model?, u?, replies?,
// prompts?, hour?, tool?, local?}
export function summarize({ label, year, today, events, notes }) {
  const days = {};
  const hours = new Array(24).fill(0);
  const models = {};
  const tools = {};
  const sources = {};
  const tokens = emptyTotals();
  const local = { tokens: 0, replies: 0 };
  let replies = 0; let prompts = 0;

  const day = (d) => (days[d] ||= { t: [0, 0, 0, 0], r: 0, p: 0 });
  for (const e of events) {
    const dd = day(e.date);
    if (e.u) {
      const src = (sources[e.source] ||= { ...emptyTotals(), replies: 0, viaTokscale: !!e.viaTokscale });
      addU(tokens, e.u);
      addU(src, e.u);
      e.u.forEach((v, i) => { dd.t[i] += v; });
      const total = e.u[0] + e.u[1] + e.u[2] + e.u[3];
      const r = e.replies ?? 1;
      replies += r; dd.r += r; src.replies += r;
      const mm = (models[e.model] ||= { tokens: 0, replies: 0 });
      mm.tokens += total; mm.replies += r;
      if (e.local) { local.tokens += total; local.replies += r; }
      if (typeof e.hour === 'number') hours[e.hour] += r;
    }
    if (e.prompts) { prompts += e.prompts; dd.p += e.prompts; }
    if (e.tool) tools[e.tool] = (tools[e.tool] || 0) + 1;
  }

  const activeDates = Object.keys(days).filter((d) => days[d].r > 0 || days[d].p > 0).sort();
  const allDates = Object.keys(days).sort();
  let busiest = null;
  for (const d of allDates) {
    const t = days[d].t.reduce((a, b) => a + b, 0);
    if (!busiest || t > busiest.tokens) busiest = { date: d, tokens: t };
  }
  const sortedDays = {};
  for (const d of allDates) sortedDays[d] = days[d];

  return {
    schema: SCHEMA,
    label,
    year: Number(year),
    generated: today,
    period: allDates.length ? { start: allDates[0], end: allDates[allDates.length - 1] } : null,
    tokens,
    replies,
    prompts,
    activeDays: activeDates.length,
    streaks: streaks(activeDates, today),
    busiestDay: busiest,
    hours,
    hoursKnown: hours.some((h) => h > 0),
    models,
    tools,
    sources,
    local: local.tokens > 0 ? local : null,
    days: sortedDays,
    notes,
  };
}

// Combine totals files from several machines.
export function mergeTotals(list, today) {
  const year = list[0].year;
  const events = [];
  const machines = {};
  for (const t of list) {
    if (t.schema !== SCHEMA) fail(`a totals file has schema "${t.schema}", expected "${SCHEMA}"`);
    if (t.year !== year) fail(`totals files are for different years (${year} and ${t.year})`);
    if (machines[t.label]) fail(`two totals files share the label "${t.label}"; give each machine its own --label`);
    machines[t.label] = { tokens: t.tokens.total, replies: t.replies, activeDays: t.activeDays };
  }
  const merged = summarize({ label: 'merged', year: String(year), today, events, notes: {} });
  // Sum the per-day, per-hour, per-model, per-tool and per-source tables directly.
  const days = {};
  for (const t of list) {
    for (const [d, v] of Object.entries(t.days)) {
      const dd = (days[d] ||= { t: [0, 0, 0, 0], r: 0, p: 0 });
      v.t.forEach((x, i) => { dd.t[i] += x; });
      dd.r += v.r; dd.p += v.p;
    }
    t.hours.forEach((h, i) => { merged.hours[i] += h; });
    for (const [k, v] of Object.entries(t.models)) {
      const m = (merged.models[k] ||= { tokens: 0, replies: 0 });
      m.tokens += v.tokens; m.replies += v.replies;
    }
    for (const [k, v] of Object.entries(t.tools)) merged.tools[k] = (merged.tools[k] || 0) + v;
    for (const [k, v] of Object.entries(t.sources)) {
      const s = (merged.sources[k] ||= { ...emptyTotals(), replies: 0, viaTokscale: v.viaTokscale });
      for (const b of [...BUCKETS, 'total', 'replies']) s[b] += v[b];
    }
    for (const b of [...BUCKETS, 'total']) merged.tokens[b] += t.tokens[b];
    merged.replies += t.replies;
    merged.prompts += t.prompts;
    if (t.local) {
      merged.local ||= { tokens: 0, replies: 0 };
      merged.local.tokens += t.local.tokens; merged.local.replies += t.local.replies;
    }
  }
  const allDates = Object.keys(days).sort();
  const sortedDays = {};
  for (const d of allDates) sortedDays[d] = days[d];
  const active = allDates.filter((d) => days[d].r > 0 || days[d].p > 0);
  let busiest = null;
  for (const d of allDates) {
    const tt = days[d].t.reduce((a, b) => a + b, 0);
    if (!busiest || tt > busiest.tokens) busiest = { date: d, tokens: tt };
  }
  Object.assign(merged, {
    days: sortedDays,
    period: allDates.length ? { start: allDates[0], end: allDates[allDates.length - 1] } : null,
    activeDays: active.length,
    streaks: streaks(active, today),
    busiestDay: busiest,
    hoursKnown: merged.hours.some((h) => h > 0),
    machines,
  });
  return merged;
}

// ---------- demo data ----------

// --demo: a believable, clearly labelled sample year for previews and README images.
// No logs are read. A seeded generator makes every run identical (same date range,
// same "today", same numbers), so the output never depends on the clock or the machine.
// It goes through summarize() and mergeTotals() like real data, as two made-up
// machines ("laptop", "desktop") plus a little local-model use via a Tokscale-style row.
const DEMO_TODAY = '2026-12-10';
const DEMO_START = '2026-01-05';

function seeded(seed) {
  // mulberry32: tiny, well-known 32-bit PRNG. Not for security; only for repeatability.
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function demoTotals() {
  const rand = seeded(20261210);
  const pick = (weights) => {
    const sum = weights.reduce((a, b) => a + b, 0);
    let r = rand() * sum;
    for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return i; }
    return weights.length - 1;
  };
  // Replies by hour: a working day with a late-morning and mid-afternoon peak.
  const HOUR_W = [1, 0.5, 0.2, 0.1, 0.1, 0.2, 0.6, 1.5, 4, 7, 9, 9.5, 6, 7, 9, 10, 8.5, 6, 4, 3.5, 4, 3.5, 2.5, 1.5];
  const STREAK = 58;
  const span = (Date.parse(`${DEMO_TODAY}T00:00:00Z`) - Date.parse(`${DEMO_START}T00:00:00Z`)) / 86400000 + 1;
  const events = { laptop: [], desktop: [] };
  const toolTotals = { laptop: 0, desktop: 0 };

  for (let i = 0; i < span; i++) {
    const date = addDays(DEMO_START, i);
    const ramp = 0.3 + 0.7 * (i / (span - 1)); // usage grows over the year
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    const fromEnd = span - 1 - i;
    let active = rand() < (0.42 + 0.4 * ramp) * (weekend ? 0.55 : 1);
    if (fromEnd < STREAK) active = true; // a current streak that is still going
    if (fromEnd === STREAK) active = false; // ...and starts cleanly
    if (i === 0) active = true; // the period starts on the first day
    if (!active) continue;

    let replies = Math.round(30 + rand() ** 2 * 420 * ramp);
    if (date === '2026-09-23') replies = 1240; // one standout busiest day
    // Later in the year more of the work moves to the larger model.
    const modelW = [0.25 + 0.6 * ramp, 0.75 - 0.5 * ramp, 0.08, 0.22];
    const MODELS = [['claude-opus-5-5', 'claude-code'], ['claude-sonnet-5-5', 'claude-code'], ['claude-haiku-5-5', 'claude-code'], ['gpt-5.5', 'codex']];
    let left = replies;
    while (left > 0) {
      const r = Math.min(left, 10 + Math.floor(rand() * 60));
      left -= r;
      const machine = rand() < 0.68 ? 'laptop' : 'desktop';
      const [model, source] = MODELS[pick(modelW)];
      // Per reply: mostly re-read context, some new context, a few hundred tokens out.
      const per = [20 + rand() * 40, 450 + rand() * 700, 1800 + rand() * 2600, 38000 + rand() * 46000];
      const u = per.map((v) => Math.round(v * r));
      events[machine].push({ date, hour: pick(HOUR_W), source, model, u, replies: r });
      toolTotals[machine] += Math.round(r * (0.9 + rand() * 0.4));
    }
    events[rand() < 0.68 ? 'laptop' : 'desktop'].push({ date, prompts: Math.max(1, Math.round(replies / (5 + rand() * 4))) });
    // A small local model on the desktop, imported the way a Tokscale export would be.
    if (i > span * 0.55 && !weekend && rand() < 0.4) {
      const r = 8 + Math.floor(rand() * 30);
      events.desktop.push({ date, source: 'opencode', viaTokscale: true, model: 'llama3.1:8b', local: true, replies: r,
        u: [Math.round(r * 9000), Math.round(r * 900), 0, 0] });
    }
  }

  // Tool calls, split roughly like real agent use. Counts only, as in real totals.
  const TOOL_SHARE = { Bash: 0.34, Read: 0.24, Edit: 0.15, Grep: 0.09, exec_command: 0.07, apply_patch: 0.04, Write: 0.03, web_search: 0.02, 'MCP tools': 0.02 };
  const machines = ['laptop', 'desktop'].map((label) => {
    const t = summarize({ label, year: DEMO_TODAY.slice(0, 4), today: DEMO_TODAY, events: events[label], notes: {} });
    t.tools = Object.fromEntries(Object.entries(TOOL_SHARE).map(([k, s]) => [k, Math.round(toolTotals[label] * s)]));
    t.machines = { [label]: { tokens: t.tokens.total, replies: t.replies, activeDays: t.activeDays } };
    return t;
  });
  const merged = mergeTotals(machines, DEMO_TODAY);
  merged.label = 'demo';
  merged.demo = true;
  return merged;
}

// ---------- page ----------

// The page prints everything in Plex Mono; Plex Sans SemiBold is only for the big numbers.
const FONTS = [
  ['IBM Plex Sans', 600, 'IBMPlexSans-SemiBold-Latin1.woff2'],
  ['IBM Plex Mono', 400, 'IBMPlexMono-Regular-Latin1.woff2'],
  ['IBM Plex Mono', 500, 'IBMPlexMono-Medium-Latin1.woff2'],
];

const sha256 = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;

export function buildHtml(pageData) {
  const tpl = fs.readFileSync(path.join(HERE, 'template', 'wrapped.html'), 'utf8');
  const fontCss = FONTS.map(([family, weight, file]) => {
    const b64 = fs.readFileSync(path.join(HERE, 'fonts', file)).toString('base64');
    return `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;font-display:block;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
  }).join('\n');
  // Escape "<" so no value in the data can close the script tag.
  const json = JSON.stringify(pageData).replace(/</g, '\\u003c');
  let html = tpl.replace('/*__FONTS__*/', () => fontCss).replace('"__DATA__"', () => json);
  if (html.includes('__DATA__') || html.includes('__FONTS__')) fail('template placeholders were not filled');
  // Content-Security-Policy: no network of any kind. Only this file's own script block
  // may run (pinned by hash). Inline styles are allowed because the bars and heatmap
  // use style attributes; with default-src 'none' and data:-only fonts and images,
  // styles cannot load or send anything either.
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const csp = `default-src 'none'; script-src ${sha256(script)}; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  return html.replace('__CSP__', () => csp);
}

// ---------- CLI ----------

function parseArgs(argv) {
  const opts = { label: 'this-machine', out: null, merge: null, demo: false, tokscale: null, year: null, claudeDir: null, codexDir: null };
  const args = [...argv];
  if (args[0] === 'merge') { args.shift(); opts.merge = []; }
  while (args.length) {
    const a = args.shift();
    const val = () => { const v = args.shift(); if (v === undefined) fail(`${a} needs a value`); return v; };
    if (a === '--label') opts.label = val();
    else if (a === '--out') opts.out = path.resolve(val());
    else if (a === '--tokscale') opts.tokscale = path.resolve(val());
    else if (a === '--year') opts.year = val();
    else if (a === '--claude-dir') opts.claudeDir = path.resolve(val());
    else if (a === '--codex-dir') opts.codexDir = path.resolve(val());
    else if (a === '--demo') opts.demo = true;
    else if (a === '-h' || a === '--help') { process.stdout.write(HELP); process.exit(0); }
    else if (a === '-v' || a === '--version') { process.stdout.write(`${VERSION}\n`); process.exit(0); }
    else if (opts.merge && !a.startsWith('-')) opts.merge.push(path.resolve(a));
    else fail(`unknown option "${a}". Try --help.`);
  }
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(opts.label) || /^\.+$/.test(opts.label)) {
    fail('--label may only use letters, numbers, dot, dash and underscore (max 40)');
  }
  if (opts.year !== null && !/^\d{4}$/.test(opts.year)) fail('--year must be four digits, e.g. 2026');
  if (opts.demo && opts.merge) fail('--demo cannot be combined with merge');
  // The demo gets its own default folder so it can never overwrite a real wrapped.html.
  opts.out ||= path.resolve(opts.demo ? 'tokenwrapped-demo' : 'tokenwrapped');
  return opts;
}

const HELP = `tokenwrapped: a year in review for your AI usage, from local logs.

Usage:
  npx @sconey/tokenwrapped [options]
  npx @sconey/tokenwrapped merge <wrapped-a.json> <wrapped-b.json> ... [--out <dir>]

Options:
  --label <name>      Name for this machine in the totals file (default "this-machine")
  --tokscale <file>   Also import a \`tokscale graph --output <file>\` export
  --out <dir>         Output folder (default ./tokenwrapped)
  --year <YYYY>       Year to cover (default: this year)
  --claude-dir <dir>  Claude Code logs (default ~/.claude/projects)
  --codex-dir <dir>   Codex logs (default ~/.codex/sessions)
  --demo              Write a page from built-in sample data, without reading any
                      logs (default folder ./tokenwrapped-demo)
  --version           Print the version

Nothing is sent anywhere. Output holds counts only.
`;

// Show a path without the home folder (the username) in it.
function showPath(p) {
  const rel = path.relative(process.cwd(), p);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) return `./${rel}`;
  const home = os.homedir();
  return p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p;
}

function fmt(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} billion`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} million`;
  return n.toLocaleString('en-US');
}

function writeOut(dir, name, content) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
}

function printSummary(t, htmlFile) {
  const lines = [];
  if (!t.period) {
    lines.push(`No usage found for ${t.year}.`);
  } else {
    const cachePct = t.tokens.total ? Math.round((t.tokens.cacheRead / t.tokens.total) * 100) : 0;
    lines.push(`${t.year}, ${t.period.start} to ${t.period.end}`);
    lines.push(`  ${fmt(t.tokens.total)} tokens (${cachePct}% cache reads)`);
    lines.push(`  ${fmt(t.replies)} AI replies, ${fmt(t.prompts)} prompts typed`);
    lines.push(`  ${t.activeDays} active days, longest streak ${t.streaks.longest} days`);
    if (t.period.start > `${t.year}-01-07`) {
      lines.push('  Note: this covers only the logs still on disk. Claude Code deletes logs after');
      lines.push('  30 days by default (setting: cleanupPeriodDays). Use --tokscale for older history.');
    }
  }
  lines.push(`Open: ${showPath(htmlFile)}`);
  process.stdout.write(lines.join('\n') + '\n');
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const today = todayLocal();
  const year = opts.year || today.slice(0, 4);

  if (opts.demo) {
    const demo = demoTotals();
    const html = writeOut(opts.out, 'wrapped.html', buildHtml(demo));
    process.stdout.write('Sample data (--demo). No logs were read.\n');
    printSummary(demo, html);
    return demo;
  }

  if (opts.merge) {
    if (opts.merge.length < 1) fail('merge needs at least one totals file');
    const list = opts.merge.map((f) => {
      try { return JSON.parse(fs.readFileSync(f, 'utf8')); }
      catch (err) { fail(`could not read a totals file (${err.code || err.name})`); }
    });
    const merged = mergeTotals(list, today);
    const html = writeOut(opts.out, 'wrapped.html', buildHtml(merged));
    printSummary(merged, html);
    return merged;
  }

  const claudeDir = opts.claudeDir
    || (process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, 'projects') : path.join(os.homedir(), '.claude', 'projects'));
  const codexDir = opts.codexDir
    || path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');

  const [claude, codex] = await Promise.all([scanClaude(claudeDir, year), scanCodex(codexDir, year)]);
  if (!claude.stats.files && !codex.stats.files) warn('no Claude Code or Codex logs found');
  const bad = claude.stats.badLines + codex.stats.badLines;
  if (bad) warn(`${bad} log lines were not valid JSON and were skipped`);

  const events = [];
  for (const r of claude.replies.values()) events.push({ date: r.date, hour: r.hour, source: 'claude-code', model: r.model, u: r.u });
  for (const d of claude.prompts.values()) events.push({ date: d, prompts: 1 });
  for (const t of claude.toolUses.values()) events.push({ date: t.date, tool: t.name });
  for (const c of codex.calls) events.push({ date: c.date, hour: c.hour, source: 'codex', model: c.model, u: c.u });
  for (const d of codex.prompts) events.push({ date: d, prompts: 1 });
  for (const t of codex.tools) events.push({ date: t.date, tool: t.name });

  const notes = { claudeOldestLog: claude.stats.oldest, codexOldestLog: codex.stats.oldest, tokscaleDaysBackfilled: 0 };
  if (opts.tokscale) {
    const ts = readTokscale(opts.tokscale, year, { 'claude-code': claude.stats.oldest, codex: codex.stats.oldest });
    for (const row of ts.rows) events.push(row);
    notes.tokscaleRowsUsed = ts.rows.length;
    notes.tokscaleRowsSkippedOverlap = ts.skippedOverlap;
    notes.tokscaleDaysBackfilled = new Set(ts.rows.filter((r) => r.source === 'claude-code' || r.source === 'codex').map((r) => r.date)).size;
  }

  const totals = summarize({ label: opts.label, year, today, events, notes });
  totals.machines = { [opts.label]: { tokens: totals.tokens.total, replies: totals.replies, activeDays: totals.activeDays } };
  writeOut(opts.out, `wrapped-${opts.label}.json`, JSON.stringify(totals, null, 1) + '\n');
  const html = writeOut(opts.out, 'wrapped.html', buildHtml(totals));
  printSummary(totals, html);
  return totals;
}

// Run when executed directly (also through an npx symlink), not when imported by tests.
const invoked = process.argv[1] && (() => {
  try { return pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url; }
  catch { return false; }
})();
if (invoked) {
  // If the reader closes the pipe early (e.g. `tokenwrapped | head -1`), stop quietly:
  // the files are already written before anything is printed.
  process.stdout.on('error', (err) => {
    if (err.code === 'EPIPE') process.exit(0);
    process.stderr.write(`tokenwrapped: error: could not print (${err.code || err.name})\n`);
    process.exit(1);
  });
  main().catch((err) => {
    process.stderr.write(`tokenwrapped: error: ${err && err.message ? err.message : err}\n`);
    process.exit(1);
  });
}
