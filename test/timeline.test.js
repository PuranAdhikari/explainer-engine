// Checks that ElevenLabs timings (on the cleaned text, e.g. "Two FA") map back
// onto the script's original words (e.g. "2FA") so captions show what was written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline } from '../render/scripts/timeline.mjs';
import { normalizeForTTS } from '../src/normalize.js';

function fakeAlignment(text, charSeconds = 0.06) {
  const characters = [...text];
  const start = characters.map((_, i) => i * charSeconds);
  return {
    characters,
    character_start_times_seconds: start,
    character_end_times_seconds: start.map((s) => s + charSeconds),
  };
}

const script = {
  id: 'r_2026_12_07_test',
  cover: { headline_lines: ['a', 'b'], highlight_word: 'a', icon: 'lock', pose: 'thinking' },
  scenes: [
    { no: 1, beat: 'question', narration: '2FA on गर्दा OTP आउँछ।', on_screen_text: 'One' },
    { no: 2, beat: 'reveal', narration: 'Samsung ले 2028 सम्म, iPhone 16 र 5G।', on_screen_text: 'Two' },
  ],
};
const photos = [{ file: 'cutouts/x.png', pose: 'thinking', gaze: 'camera' }];

test('captions keep original spelling and follow voice timing', () => {
  const narration = script.scenes.map((s) => s.narration).join(' ');
  const spoken = normalizeForTTS(narration);
  assert.notEqual(spoken, narration); // the voice really heard different words
  const t = buildTimeline({ script, alignment: fakeAlignment(spoken), photos });
  const words = t.chunks.flatMap((c) => c.words.map((w) => w.text));
  assert.deepEqual(words, narration.split(/\s+/));
  assert.equal(t.estimated, false);
  // times are increasing and the scene change happens at the first word of scene 2
  const all = t.chunks.flatMap((c) => c.words);
  for (let i = 1; i < all.length; i++) assert.ok(all[i].from >= all[i - 1].from);
  const firstOfScene2 = all[narration.split(/\s+/).indexOf('Samsung')];
  assert.equal(t.scenes[1].from, firstOfScene2.from);
});

test('cover photo, mirroring and colours rotate between reels', async () => {
  const { chooseCover } = await import('../render/scripts/timeline.mjs');
  const photos = ['a', 'b', 'c'].map((n) => ({ file: `cutouts/${n}.png`, pose: 'pointing', gaze: 'right', mirror_ok: true }));
  const recent = [];
  const seen = new Set();
  for (let seed = 0; seed < 3; seed++) {
    const c = chooseCover({ photos, pose: 'pointing', seed: seed * 13, recent });
    assert.ok(!recent.slice(0, 2).some((r) => r.photo === c.photo.file), 'repeats a recent photo');
    assert.ok(!recent.slice(0, 3).some((r) => r.theme === c.theme), 'repeats a recent colour');
    seen.add(c.photo.file);
    recent.unshift({ photo: c.photo.file, mirror: c.mirror, theme: c.theme });
  }
  assert.equal(seen.size, 3);
  // Mirrored right-gaze photo looks left.
  const m = chooseCover({ photos: [photos[0]], pose: 'pointing', seed: 8, recent: [{ photo: 'cutouts/a.png', mirror: false, theme: 0 }] });
  assert.equal(m.mirror, true);
  assert.equal(m.gaze, 'left');
});
