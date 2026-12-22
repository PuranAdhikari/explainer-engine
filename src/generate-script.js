// Generate one reel script with Claude (+ optional review loop).
// Usage:
//   node src/generate-script.js --question "Why is airport Wi-Fi free?" --take "Free Wi-Fi isn't free; you pay with data" [--pillar hidden-truths] [--research] [--review]
// Writes output/<id>/script.json, script.md and (with --review) review.json.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, validateScript } from './lib.js';
import { renderMarkdown } from './render-md.js';
import { reelId, writeScript } from './write-script.js';
import { reviewLoop } from './review.js';
import { researchFacts } from './research.js';
import { record, reelCost, usd } from './usage.js';

const { values: args } = parseArgs({
  options: {
    question: { type: 'string' },
    take: { type: 'string' },
    pillar: { type: 'string' },
    research: { type: 'boolean', default: false },
    review: { type: 'boolean', default: false },
  },
});

if (!args.question || !args.take) {
  console.error('Required: --question "<the reel question>" --take "<your one-line point of view>"');
  process.exit(1);
}

const id = reelId(args.question);
const dir = join(ROOT, 'output', id);
mkdirSync(dir, { recursive: true });
const track = (step, model, u) => record(dir, step, model, u);

let facts;
if (args.research) {
  const r = await researchFacts({ question: args.question, take: args.take, pillar: args.pillar });
  track('research', r.model, r.usage);
  facts = r.facts;
  writeFileSync(join(dir, 'research.md'), facts);
}
const base = { id, question: args.question, take: args.take, pillar: args.pillar, facts };
const w = await writeScript(base);
track('script', w.model, w.usage);
let { script } = w;

if (args.review) {
  const r = await reviewLoop({ script, ...base, onUsage: track });
  script = r.script;
  writeFileSync(join(dir, 'review.json'), JSON.stringify(r.reviews, null, 2));
  console.log(`review: ${r.reviews.length} round(s), ${r.unresolved ? 'UNRESOLVED' : 'passed'} — scores ${JSON.stringify(r.final.scores)}`);
}
console.log(`Claude cost so far: ${usd(reelCost(dir))}`);

const result = validateScript(script);
writeFileSync(join(dir, 'script.json'), JSON.stringify(script, null, 2));
writeFileSync(join(dir, 'script.md'), renderMarkdown(script, result));
console.log(`${result.ok ? 'OK' : 'NEEDS REVIEW'} — ${result.chars} characters — ${dir}`);
if (!result.ok) console.log(result.errors.map((e) => `  - ${e}`).join('\n'));
