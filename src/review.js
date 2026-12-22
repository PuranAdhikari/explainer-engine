// Second-opinion review loop (design doc 5.1): a different model critiques,
// Claude revises, at most 2 revision rounds. The reviewer never rewrites.
//
// Reviewer: OpenAI if OPENAI_API_KEY is set (a genuinely different model),
// otherwise Claude with the reviewer prompt.

import 'dotenv/config';
import { complete } from './llm.js';
import { extractJson, narration, readText } from './lib.js';
import { writeScript } from './write-script.js';
import { addAnthropic, emptyUsage } from './usage.js';

const MAX_ROUNDS = 2;

function reviewerPrompt() {
  // The reviewer judges against the same brand rules the writer follows.
  return readText('prompts/review-system.md').replace('{{BRAND_BIBLE}}', readText('prompts/script-system.md').split('## Examples of Puran')[0]);
}

// OpenAI retires models; map retired names to their official replacements
// (developers.openai.com/api/docs/deprecations) so an old .env keeps working.
const RETIRED = { 'gpt-5-mini': 'gpt-6.1-terra', 'gpt-5-mini-2025-08-07': 'gpt-6.1-terra', 'gpt-5-nano': 'gpt-6-luna', 'gpt-4o-mini': 'gpt-6-luna', 'gpt-4.1-mini': 'gpt-6-luna' };
const openaiModel = () => {
  const m = process.env.OPENAI_MODEL || 'gpt-6.1-terra';
  return RETIRED[m] ?? m;
};

async function askOpenAI(system, user) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: openaiModel(),
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI review failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const u = emptyUsage();
  u.input = data.usage?.prompt_tokens ?? 0;
  u.output = data.usage?.completion_tokens ?? 0;
  return { text: data.choices[0].message.content, usage: u, model: openaiModel() };
}

async function askClaude(system, user) {
  const m = process.env.ANTHROPIC_REVIEW_MODEL || process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
  const r = await complete({ system, messages: [{ role: 'user', content: user }], model: m, maxTokens: 2000, cache: true });
  return { text: r.text, usage: r.usage, model: r.model };
}

export async function reviewOnce(script, round) {
  const system = reviewerPrompt();
  const user = [
    `Round: ${round}`,
    `Narration length: ${narration(script).length} characters`,
    'Script JSON:',
    JSON.stringify(script),
  ].join('\n');
  // If ChatGPT is unavailable (retired model, outage, billing), Claude reviews instead
  // so the reel isn't blocked.
  let ans;
  let reviewer = 'claude';
  if (process.env.OPENAI_API_KEY) {
    try {
      ans = await askOpenAI(system, user);
      reviewer = 'openai';
    } catch (err) {
      console.warn(`[review] ChatGPT failed (${err.message.slice(0, 160)}), Claude reviews instead`);
    }
  }
  ans ??= await askClaude(system, user);
  const review = extractJson(ans.text);
  Object.defineProperty(review, '_usage', { value: { usage: ans.usage, model: ans.model }, enumerable: false });
  review.round = round;
  review.reviewer = reviewer;
  // Enforce the pass rule ourselves rather than trusting the verdict field.
  const scores = Object.values(review.scores ?? {});
  review.pass = (review.blocking_issues ?? []).length === 0 && scores.length > 0 && scores.every((s) => s >= 4);
  return review;
}

/**
 * Review and revise up to MAX_ROUNDS times. If the script passes but the reviewer
 * still has suggestions, Claude makes one polish pass and the reviewer checks it;
 * the polished version is kept only if it also passes.
 * `onUsage(step, model, usage)` is called for every model call (for cost tracking).
 * Returns the final script, every review, and whether it ended unresolved.
 */
export async function reviewLoop({ script, question, take, pillar, facts, onUsage = () => {} }) {
  const reviews = [];
  const review = async (s, round) => {
    const r = await reviewOnce(s, round);
    onUsage('review', r._usage.model, r._usage.usage);
    reviews.push(r);
    return r;
  };
  const revise = async (previous, feedback, step) => {
    const out = await writeScript({ id: previous.id, question, take, pillar, facts, previous, feedback });
    onUsage(step, out.model, out.usage);
    return out;
  };

  let current = script;
  let last;
  for (let round = 1; round <= MAX_ROUNDS + 1; round++) {
    last = await review(current, round);
    if (last.pass || round > MAX_ROUNDS) break;
    const feedback = last.blocking_issues.map((i) => `Scene ${i.scene}: ${i.issue}`);
    if (!feedback.length) feedback.push(...(last.suggestions ?? []).slice(0, 3).map((i) => `Scene ${i.scene}: ${i.issue}`));
    const { script: revised, result } = await revise(current, feedback, 'revision');
    if (result.ok) current = revised;
  }

  // Polish: apply the reviewer's suggestions once, even when the script already passed.
  if (last.pass && (last.suggestions ?? []).length && process.env.POLISH !== 'false') {
    const feedback = last.suggestions.slice(0, 3).map((i) => `Scene ${i.scene}: ${i.issue}`);
    const { script: polished, result } = await revise(current, feedback, 'polish');
    if (result.ok) {
      const check = await review(polished, reviews.length + 1);
      check.polish = true;
      if (check.pass) { current = polished; last = check; } else check.discarded = true;
    }
  }
  return { script: current, reviews, final: last, unresolved: !last.pass };
}
