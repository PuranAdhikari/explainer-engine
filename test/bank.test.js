import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickOptions, loadBank } from '../src/bank.js';

test('bank questions are well-formed and unique', () => {
  const { questions } = loadBank();
  const ids = new Set();
  for (const q of questions) {
    assert.ok(!ids.has(q.id), `duplicate ${q.id}`); ids.add(q.id);
    assert.ok(q.question.endsWith('?'), `${q.id} is not a question`);
    assert.ok(['new', 'drafted', 'used', 'dropped'].includes(q.status));
    assert.ok(Number.isInteger(q.nepal) && q.nepal >= 1 && q.nepal <= 10, `${q.id} needs a nepal score`);
    if (q.status === 'new') assert.ok(q.nepal >= 7, `${q.id} is new but not Nepal-relevant`);
    assert.ok(q.score >= 40 && q.score <= 50);
  }
});

// The public copy of the repo ships only published topics, so there is nothing new to pick there.
const noNew = !loadBank().questions.some((q) => q.status === 'new') && 'bank has no new questions (public copy)';

test('picks 3 new questions from different pillars, skipping recent ones', { skip: noNew }, () => {
  const opts = pickOptions({ count: 3, recentPillars: ['hidden-truths'] });
  assert.equal(opts.length, 3);
  assert.ok(opts.every((q) => q.status === 'new' && q.nepal >= 7));
  assert.ok(opts.every((q) => q.pillar !== 'hidden-truths'));
  assert.equal(new Set(opts.map((q) => q.pillar)).size, 3);
});

test('no career question when one was used this week', { skip: noNew }, () => {
  const opts = pickOptions({ count: 10, careerUsedThisWeek: true });
  assert.ok(opts.every((q) => q.pillar !== 'career'));
});

import { findSimilar } from '../src/bank.js';

test('duplicate check finds published topics', () => {
  assert.equal(findSimilar('Is incognito mode private?')[0]?.id, 'q033');
  assert.equal(findSimilar('Is my phone listening to me for ads?')[0]?.id, 'q034');
  assert.equal(findSimilar('How does Google Maps know about traffic jams?')[0]?.id, 'q001');
  assert.deepEqual(findSimilar('Why does my laptop fan get loud?'), []);
});

test('views shift topic picking towards pillars that perform', async () => {
  const { pillarBoostFromViews } = await import('../src/bank.js');
  const reels = [
    { pillar: 'hidden-truths', views: 20000 }, { pillar: 'hidden-truths', views: 16000 },
    { pillar: 'career', views: 2000 }, { pillar: 'career', views: 3000 },
  ];
  const b = pillarBoostFromViews(reels);
  assert.ok(b['hidden-truths'] > 0);
  assert.ok(b.career < 0);
  assert.deepEqual(pillarBoostFromViews(reels.slice(0, 2)), {});
});

test('questions on the same subject as a recent reel are spotted', async () => {
  const { keyTerms, recentOverlap } = await import('../src/bank.js');
  assert.ok(keyTerms('What actually happens when you scan a QR and pay with eSewa?').has('qr'));
  const used = { id: 'a', status: 'used', question: "Can someone scam you by swapping a shop's payment QR code?", used_on: new Date().toISOString().slice(0, 10) };
  const q = { id: 'b', question: 'What actually happens when you scan a QR and pay with eSewa or Khalti?' };
  assert.equal(recentOverlap(q, [used, q]).length, 1);
  assert.equal(recentOverlap({ id: 'c', question: 'Why do browsers use so much RAM?' }, [used]).length, 0);
});
