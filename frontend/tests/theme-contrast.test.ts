import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const [light, dark] = css.split(':root[data-theme="dark"] {');
type RGB = number[];

function luminance(channels: RGB) {
  const [r, g, b] = channels.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

for (const [mode, source] of [
  ['light', light],
  ['dark', dark],
] as const) {
  test(
    mode + ' theme contrast across surfaces, statuses, charts and controls',
    () => {
      const colors = new Map(
        Array.from(
          source.matchAll(
            /--(?:color-)?([\w-]+): (#[\da-f]{6}|rgba\([^)]+\));/gi,
          ),
          (m) => [m[1], m[2]],
        ),
      );
      function rgb(name: string, base?: RGB): RGB {
        if (name === 'white') return [255, 255, 255];
        const raw = colors.get(name);
        assert.ok(raw, name);
        if (raw.startsWith('#'))
          return raw
            .slice(1)
            .match(/../g)!
            .map((x) => parseInt(x, 16));
        const values = raw.slice(5, -1).split(',').map(Number);
        assert.ok(base);
        return base.map((c, i) => c * (1 - values[3]) + values[i] * values[3]);
      }
      function check(fg: string, bg: string, minimum = 4.5) {
        const a = luminance(rgb(fg)) + 0.05;
        const b = luminance(rgb(bg, rgb('surface-elevated'))) + 0.05;
        const contrast = Math.max(a / b, b / a);
        assert.ok(
          contrast >= minimum,
          mode + ' ' + fg + '/' + bg + ' ' + contrast.toFixed(2),
        );
      }
      for (const bg of [
        'canvas',
        'sidebar',
        'surface',
        'surface-subtle',
        'surface-elevated',
        'surface-muted',
      ]) {
        for (const fg of [
          'ink',
          'ink-secondary',
          'muted',
          'muted-light',
          'primary-ink',
          'chart-tick',
        ])
          check(fg, bg);
        check('border-input', bg, 3);
      }
      for (const tone of ['success', 'warning', 'info', 'danger'])
        check(tone + '-ink', tone + '-bg');
      check('primary-ink', 'primary-tint');
      check('charcoal-ink', 'charcoal-bg');
      for (const bg of ['primary', 'primary-hover', 'danger'])
        check('white', bg);
      for (const line of [
        'brand',
        'green',
        'amber',
        'red',
        'pink',
        'indigo',
        'blue',
        'orange',
        'teal',
      ])
        check('chart-' + line, 'surface', 3);
    },
  );
}
