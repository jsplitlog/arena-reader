// The custom properties at the top of styles.css against shared/tokens.json.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const tokens = require('../shared/tokens.json');

const css = readFileSync(join(__dirname, '../styles.css'), 'utf8');
const roots = [...css.matchAll(/:root \{([\s\S]*?)\n\s*\}/g)].map((m) =>
  Object.fromEntries([...m[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((p) => [p[1], p[2].trim()])));
const light = roots[0];
const dark = { ...light, ...roots[1] };

const read = (path) => {
  const { $value } = path.split('.').reduce((at, key) => at[key], tokens);
  return typeof $value === 'string' ? read($value.slice(1, -1)) : $value;
};

const hex = (color) => {
  const rgb = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
  if (rgb) return '#' + rgb.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
  const short = color.match(/^#(.)(.)(.)$/);
  return (short ? '#' + short.slice(1).map((c) => c + c).join('') : color).toUpperCase();
};

const COLORS = {
  '--bg': 'background.primary',
  '--surface': 'background.surface',
  '--input-bg': 'background.input',
  '--fg': 'label.primary',
  '--fg-secondary': 'label.secondary',
  '--fg-muted': 'label.muted',
  '--border': 'border.separator',
  '--border-control': 'border.control',
  '--border-active': 'border.active',
  '--accent': 'accent.primary',
  '--success': 'feedback.success',
  '--skeleton-base': 'skeleton.base',
  '--skeleton-sheen': 'skeleton.sheen',
};

for (const [name, path] of Object.entries(COLORS)) {
  test(`Color: ${name}`, () => {
    assert.equal(hex(light[name]), read(`color.semantic.${path}.light`).hex, 'light');
    assert.equal(hex(dark[name]), read(`color.semantic.${path}.dark`).hex, 'dark');
  });
}

const SIZES = {
  '--space-1': 'spacing.xs',
  '--space-2': 'spacing.sm',
  '--space-3': 'spacing.md',
  '--space-4': 'spacing.lg',
  '--space-6': 'spacing.xl',
  '--space-8': 'spacing.xxl',
  '--gutter': 'spacing.feedGutter',
  '--block-w': 'feed.gridMinimumColumnWidth',
  '--maxw': 'feed.maximumListWidth',
  '--maxw-grid': 'feed.maximumGridWidth',
};

for (const [name, path] of Object.entries(SIZES)) {
  test(`Size: ${name}`, () => {
    assert.equal(light[name], `${read(path).value}px`);
  });
}

// Tokens are drawn at 16px to the rem.
test('Size: --radius', () => {
  assert.equal(parseFloat(light['--radius']) * 16, read('radius.control').value);
});
