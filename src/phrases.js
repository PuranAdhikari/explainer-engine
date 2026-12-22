// Longer English phrases ("Fair Usage Policy", "fair usage limit") make the cloned voice switch
// to an American accent. Single English words (data, speed) sound fine. So, before narration,
// phrases of 3+ English words, or 2+ Capitalised words, are rewritten in Devanagari the way a
// Nepali speaker says them (फेयर युसेज पोलिसी). Each new phrase is asked once and saved in
// brand/pronunciation.json ("terms"), so it stays the same in every reel and can be corrected
// from Telegram with /say. Set ENGLISH_PHRASES=keep to turn this off.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.js';

export const DICT_PATH = () => join(ROOT, 'brand', 'pronunciation.json');

const WORD = "[A-Za-z][A-Za-z'’-]*";
// Runs of Latin words separated by single spaces.
const RUN = new RegExp(`(?<![A-Za-z0-9])${WORD}(?: ${WORD})+(?![A-Za-z0-9])`, 'g');

export function englishPhrases(text, terms = {}) {
  const known = new Set(Object.keys(terms).map((t) => t.toLowerCase()));
  const found = new Set();
  for (const m of text.match(RUN) ?? []) {
    const words = m.split(' ');
    const titled = words.filter((w) => /^[A-Z][a-z]/.test(w)).length >= 2;
    if ((words.length >= 3 || titled) && !known.has(m.toLowerCase()) && !/^[A-Z]{2,}$/.test(words.join(''))) found.add(m);
  }
  return [...found];
}

export function readDict() {
  return JSON.parse(readFileSync(DICT_PATH(), 'utf8'));
}

export function addTerms(map) {
  const d = readDict();
  d.terms = { ...(d.terms ?? {}), ...map };
  writeFileSync(DICT_PATH(), JSON.stringify(d, null, 2) + '\n');
  return d.terms;
}

export function removeTerm(term) {
  const d = readDict();
  const key = Object.keys(d.terms ?? {}).find((k) => k.toLowerCase() === term.toLowerCase());
  if (!key) return false;
  delete d.terms[key];
  writeFileSync(DICT_PATH(), JSON.stringify(d, null, 2) + '\n');
  return true;
}

const SYSTEM = `You write English phrases in Devanagari exactly the way an educated Nepali speaker says them in a casual Nepali tech video — plain Nepali-English pronunciation, not American.
Examples: "Fair Usage Policy" -> "फेयर युसेज पोलिसी"; "fair usage limit" -> "फेयर युसेज लिमिट"; "Google Play Store" -> "गुगल प्ले स्टोर"; "screen time limit" -> "स्क्रिन टाइम लिमिट"; "two factor authentication" -> "टु फ्याक्टर अथेन्टिकेसन".
Reply with JSON only: {"<phrase exactly as given>": "<Devanagari>", ...}`;

// Returns {phrase: devanagari} for phrases not yet in the dictionary, and saves them.
export async function learnPhrases(text, { complete, record } = {}) {
  if (process.env.ENGLISH_PHRASES === 'keep') return {};
  const phrases = englishPhrases(text, readDict().terms);
  if (!phrases.length) return {};
  try {
    const r = await complete({ system: SYSTEM, model: process.env.PHRASE_MODEL || 'claude-haiku-5-5', maxTokens: 800,
      messages: [{ role: 'user', content: JSON.stringify(phrases) }] });
    record?.(r);
    const json = JSON.parse(r.text.slice(r.text.indexOf('{'), r.text.lastIndexOf('}') + 1));
    const map = {};
    for (const p of phrases) if (typeof json[p] === 'string' && /[ऀ-ॿ]/.test(json[p]) && !/[A-Za-z]/.test(json[p])) map[p] = json[p].trim();
    if (Object.keys(map).length) addTerms(map);
    return map;
  } catch (e) {
    console.warn(`English phrase spelling skipped (${e.message}); narration keeps the English.`);
    return {};
  }
}
