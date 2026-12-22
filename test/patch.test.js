import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyPatch, repairScript } from '../src/write-script.js';

test('a revision patch changes only the scenes and fields it names', () => {
  const prev = JSON.parse(readFileSync(new URL('../samples/01-airport-wifi.json', import.meta.url)));
  const patch = { scenes: [{ no: 2, narration: 'नयाँ लाइन' }], cover: { ...prev.cover, highlight_word: 'Wi-Fi' } };
  const out = applyPatch(prev, patch);
  assert.equal(out.scenes.find((s) => s.no === 2).narration, 'नयाँ लाइन');
  assert.equal(out.scenes.find((s) => s.no === 2).beat, prev.scenes.find((s) => s.no === 2).beat);
  assert.deepEqual(out.scenes.find((s) => s.no === 3), prev.scenes.find((s) => s.no === 3));
  assert.equal(out.cover.highlight_word, 'Wi-Fi');
  assert.deepEqual(out.captions, prev.captions);
  assert.equal(prev.scenes.find((s) => s.no === 2).narration !== 'नयाँ लाइन', true);
});

test('a patch with unnumbered scenes updates them in place instead of appending', () => {
  const prev = JSON.parse(readFileSync(new URL('../samples/01-airport-wifi.json', import.meta.url)));
  const patch = { scenes: prev.scenes.map((sc) => ({ beat: sc.beat, narration: sc.narration + ' ', visual_cue: { stock_query: 'x' } })) };
  const out = applyPatch(prev, patch);
  assert.equal(out.scenes.length, prev.scenes.length);
  assert.ok(out.scenes.every((sc, i) => sc.no === prev.scenes[i].no && sc.on_screen_text === prev.scenes[i].on_screen_text));
  assert.equal(out.scenes[0].visual_cue.description, prev.scenes[0].visual_cue.description);
  assert.equal(out.scenes[0].visual_cue.stock_query, 'x');
});

test('a script with appended unnumbered copies is folded back to 7 scenes', () => {
  const prev = JSON.parse(readFileSync(new URL('../samples/01-airport-wifi.json', import.meta.url)));
  const broken = { ...prev, scenes: [...prev.scenes.map((sc) => ({ beat: sc.beat, narration: 'new ' + sc.narration, visual_cue: { stock_query: 'q' } })), ...prev.scenes] };
  const out = repairScript(broken);
  assert.equal(out.scenes.length, prev.scenes.length);
  assert.ok(out.scenes.every((sc) => sc.no != null && sc.narration.startsWith('new ') && sc.on_screen_text && sc.visual_cue.description));
});

test('YouTube title and description: from the script, or built for older scripts', async () => {
  const { youtubeMeta } = await import('../src/pack.js');
  const prev = JSON.parse(readFileSync(new URL('../samples/01-airport-wifi.json', import.meta.url)));
  const old = youtubeMeta(prev);
  assert.ok(old.title.length <= 100 && old.title.includes('Nepali'));
  assert.ok(old.description.includes('#Shorts') && old.description.includes('#NepaliTech'));
  assert.equal((old.description.match(/#Shorts/g) || []).length, 1);
  const s = { ...prev, youtube: { title: 'Airport Wi-Fi किन Free हुन्छ? | Nepali', description: 'line one\nline two', hashtags: ['#Shorts', '#NepaliTech', '#WiFi'] } };
  const m = youtubeMeta(s);
  assert.equal(m.title, 'Airport Wi-Fi किन Free हुन्छ? | Nepali');
  assert.ok(m.description.startsWith('line one\nline two\n\n#Shorts #NepaliTech #WiFi'));
});
