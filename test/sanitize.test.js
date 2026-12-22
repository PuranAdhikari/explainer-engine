import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sanitizeScript } from '../src/sanitize.js';
import { validateScript } from '../src/lib.js';

const sample = () => JSON.parse(readFileSync(new URL('../samples/01-airport-wifi.json', import.meta.url)));

test('stray visual fields on scenes are moved into visual_cue', () => {
  const s = sample();
  s.scenes = s.scenes.map((sc) => ({ ...sc, stock_query: 'x', stock_alternatives: ['y'] }));
  const out = sanitizeScript(s);
  assert.ok(validateScript(out).ok, validateScript(out).errors.join('; '));
  assert.ok(out.scenes.every((sc) => !('stock_query' in sc)));
});

test('appended unnumbered revision is folded back and missing fields kept', () => {
  const s = sample();
  s.scenes = [...s.scenes.map((sc) => ({ beat: sc.beat, narration: sc.narration, visual_cue: { stock_query: 'z' } })), ...s.scenes];
  const out = sanitizeScript(s);
  assert.equal(out.scenes.length, sample().scenes.length);
  assert.ok(validateScript(out).ok, validateScript(out).errors.join('; '));
});

test('diagram "steps", long labels and bad numbering are fixed', () => {
  const s = sample();
  s.scenes[2].diagram = { steps: [{ icon: '📱', label: 'एकदमै लामो label जुन धेरै लामो छ' }, { icon: '🏦', label: 'Bank' }], alert: 7 };
  s.scenes.forEach((sc, i) => { sc.no = i + 5; });
  s.scenes[0].on_screen_text = 'This overlay text is definitely longer than forty characters';
  const out = sanitizeScript(s);
  assert.ok(validateScript(out).ok, validateScript(out).errors.join('; '));
  assert.deepEqual(out.scenes.map((x) => x.no), out.scenes.map((_, i) => i + 1));
  assert.equal(out.scenes[2].diagram.alert, undefined);
});
