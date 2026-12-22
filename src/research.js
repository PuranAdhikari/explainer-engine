// Cheap fact research: Claude Haiku with at most 3 web searches writes a short
// fact sheet. The script writer then works from this sheet without web access,
// and rewrites reuse it, so a reel pays for research once.

import 'dotenv/config';
import { complete } from './llm.js';

export const researchModel = () => process.env.RESEARCH_MODEL || 'claude-haiku-5-5';

export async function researchFacts({ question, take, pillar }) {
  const system = [
    'You research facts for a 60-second Nepali tech explainer reel for a general audience in Nepal.',
    'Use web search (at most 3 searches) to check the key facts. Prefer primary sources: official Nepal government, NTA, Nepal Rastra Bank, company docs, standards bodies, reputable news.',
    'Then write a FACT SHEET in English, at most 250 words:',
    '- 5 to 10 short bullet facts that answer the question, each ending with (source domain, year).',
    '- Mark anything you could not confirm as UNVERIFIED.',
    '- Add a line "Avoid:" with common myths or outdated claims on this topic, if any.',
    'Do not write the script. No preamble.',
  ].join('\n');
  const user = `Question: ${question}\n${take ? `Angle: ${take}\n` : ''}${pillar ? `Pillar: ${pillar}\n` : ''}`;
  const r = await complete({ system, messages: [{ role: 'user', content: user }], model: researchModel(), maxTokens: 2000, webSearch: 3 });
  const facts = r.text.trim();
  if (!facts) throw new Error('Research returned no fact sheet');
  return { facts, usage: r.usage, model: r.model };
}
