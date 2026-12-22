import { test } from 'node:test';
import assert from 'node:assert/strict';
import { englishPhrases } from '../src/phrases.js';

test('finds long or titled English phrases, skips short words and known terms', () => {
  const t = 'यसलाई Fair Usage Policy भनिन्छ। speed घट्छ। app बाट fair usage limit हेर्नुहोस्। Google Pay र OTP code';
  assert.deepEqual(englishPhrases(t, {}), ['Fair Usage Policy', 'fair usage limit', 'Google Pay']);
  assert.deepEqual(englishPhrases(t, { 'fair usage limit': 'x', 'Fair Usage Policy': 'y', 'Google Pay': 'z' }), []);
});
