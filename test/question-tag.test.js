import test from 'node:test';
import assert from 'node:assert/strict';
import { tagQuestions, stripTags, QUESTION_TAG } from '../src/normalize.js';

test('only question sentences get the tag', () => {
  const t = tagQuestions('यो राम्रो हो। तपाईं wallet मा कति दिनसम्म पैसा राख्नुहुन्छ?');
  assert.equal(t, `यो राम्रो हो। ${QUESTION_TAG} तपाईं wallet मा कति दिनसम्म पैसा राख्नुहुन्छ?`);
});

test('tag characters are removed from the alignment', () => {
  const text = 'अ। [x y] ब?';
  const a = { characters: [...text], character_start_times_seconds: [...text].map((_, i) => i), character_end_times_seconds: [...text].map((_, i) => i + 1) };
  const out = stripTags(a);
  assert.equal(out.characters.join(''), 'अ। ब?');
  assert.deepEqual(out.character_start_times_seconds, [0, 1, 2, 9, 10]);
});

import { fixStops } from '../src/sanitize.js';
test('full stop after an English word, । after Nepali', () => {
  assert.equal(fixStops('अनि successfully rolled out। Incident सकियो।'), 'अनि successfully rolled out. Incident सकियो।');
});

import { normalizeForTTS } from '../src/normalize.js';
test('years in English, plain numbers in Nepali', () => {
  const out = normalizeForTTS('2018-19 मा 343 थिए, 16,096 र रु. 75 लाख, 10%', {});
  assert.equal(out, 'Twenty eighteen to nineteen मा तीन सय त्रिचालीस थिए, सोह्र हजार छयानब्बे र रुपैयाँ पचहत्तर लाख, दश प्रतिशत');
});
