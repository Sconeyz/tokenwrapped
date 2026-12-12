// WCAG AA contrast, computed from the CSS palette blocks in the page template.
// Every [data-surface="<surface>-<mode>"] block is checked: the desk (page) and the
// receipt slip, each in light and dark.
//   Text (text, muted) on its background:                 >= 4.5:1
//   Data marks (lowest heat level, teal bars, amber marks): >= 3:1
//   Focus ring and control borders / dotted leaders:      >= 3:1
// Amber is only ever used for graphics and large type, so 3:1 is the right bar for it.
// The cards are drawn with the same variables, so this covers them too.
// To see it FAIL for real: CONTRAST_PLANT=1 node --test test/contrast.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

export const SURFACES = ['desk-light', 'slip-light', 'desk-dark', 'slip-dark'];

export function palettes(css) {
  const out = {};
  for (const s of SURFACES) {
    const m = css.match(new RegExp(`\\[data-surface="${s}"\\]\\s*\\{([^}]*)\\}`));
    if (!m) throw new Error(`palette block for ${s} not found in the template`);
    out[s] = Object.fromEntries([...m[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((x) => [x[1], x[2]]));
  }
  return out;
}

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const CHECKS = [
  ['text', 'bg', 4.5, 'body text and big numbers'],
  ['muted', 'bg', 4.5, 'secondary text'],
  ['focus', 'bg', 3, 'focus ring'],
  ['line', 'bg', 3, 'button borders, dotted leaders'],
  // Desk surfaces carry no charts (the slip sits on them), so these skip there.
  ['heat-1', 'bg', 3, 'lowest non-empty heatmap level', true],
  ['accent', 'bg', 3, 'teal bars', true],
  ['amber', 'bg', 3, 'amber highlight (graphics, large type)', true],
];

export function checkContrast(p) {
  const rows = [];
  for (const surface of Object.keys(p)) {
    for (const [fg, bg, min, what, dataOnly] of CHECKS) {
      if (dataOnly && surface.startsWith('desk')) continue;
      const a = p[surface][fg], b = p[surface][bg];
      if (!a || !b) { rows.push({ surface, pair: `${fg} on ${bg}`, what, missing: true, pass: false }); continue; }
      const r = ratio(a, b);
      rows.push({ surface, pair: `${fg} on ${bg}`, what, fg: a, bg: b, ratio: Math.round(r * 100) / 100, min, pass: r >= min });
    }
  }
  return rows;
}

const css = fs.readFileSync(path.join(ROOT, 'template', 'wrapped.html'), 'utf8');
const real = palettes(css);
if (process.env.CONTRAST_PLANT) real['slip-light'].muted = '#BBBBBB';

test('WCAG AA contrast on every surface, both modes', () => {
  const rows = checkContrast(real);
  if (process.env.CONTRAST_TABLE) console.log(JSON.stringify(rows));
  assert.equal(new Set(rows.map((r) => r.surface)).size, SURFACES.length, 'every palette block checked');
  const failing = rows.filter((r) => !r.pass);
  assert.deepEqual(failing, [], 'colors below the WCAG AA minimum');
});

test('CONTROL: a too-light color fails the check', () => {
  const planted = structuredClone(palettes(css));
  planted['slip-light'].muted = '#BBBBBB';
  planted['slip-dark'].amber = '#2A2A28';
  const failing = checkContrast(planted).filter((r) => !r.pass).map((r) => `${r.surface} ${r.pair}`);
  assert.deepEqual(failing, ['slip-light muted on bg', 'slip-dark amber on bg']);
});
