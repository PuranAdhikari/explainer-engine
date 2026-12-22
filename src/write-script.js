// Write (or revise) one reel script with Claude and validate it against the contract.
// Used by the CLI (generate-script.js) and the Telegram bot.

import 'dotenv/config';
import { buildScriptSystemPrompt, extractJson, ROOT, slugify, validateScript } from './lib.js';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadBank } from './bank.js';
import { emptyUsage } from './usage.js';
import { complete } from './llm.js';
import { geminiComplete, geminiReady } from './gemini.js';
import { sanitizeScript } from './sanitize.js';

export const model = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

const SCHEMA_KEYS = JSON.parse(readFileSync(join(ROOT, 'schema', 'script.schema.json'), 'utf8')).properties;

// Revisions return only what changed: output tokens (Nepali text is token-heavy)
// are most of the cost, so this cuts a rewrite to a fraction.
const PATCH_RULES = [
  'Return ONLY a JSON patch with what changed:',
  '- "scenes": the changed scenes only, each one complete with ALL its fields ("no", "beat", "narration", "on_screen_text", "visual_cue" with "description", ...);',
  '- any other top-level field you changed (e.g. "captions", "hashtags", "cover", "fact_check", "take"), complete;',
  '- "remove_scenes": [numbers] only if you drop scenes (then renumber in "scenes" as needed).',
  'Do not repeat unchanged scenes or fields. No prose, just the JSON.',
].join('\n');

export function applyPatch(prev, patch) {
  const out = structuredClone(prev);
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'scenes' || k === 'remove_scenes') continue;
    out[k] = v;
  }
  if (Array.isArray(patch.remove_scenes)) out.scenes = out.scenes.filter((sc) => !patch.remove_scenes.includes(sc.no));
  const patchScenes = patch.scenes ?? [];
  // A patch that lists every scene in order is a full replacement, matched by position.
  const byPosition = patchScenes.length === out.scenes.length && patchScenes.some((sc) => sc.no == null);
  patchScenes.forEach((sc, k) => {
    // Find the scene this patch is for: its number, else its beat (unique per script), else its position.
    let i = sc.no != null ? out.scenes.findIndex((x) => x.no === sc.no) : -1;
    if (i < 0 && sc.no == null && sc.beat) {
      const same = out.scenes.filter((x) => x.beat === sc.beat);
      if (same.length === 1) i = out.scenes.indexOf(same[0]);
    }
    if (i < 0 && byPosition) i = k;
    if (i >= 0) {
      const old = out.scenes[i];
      out.scenes[i] = { ...old, ...sc, no: old.no, visual_cue: { ...old.visual_cue, ...(sc.visual_cue ?? {}) } };
    } else if (sc.no != null && sc.beat && sc.narration && sc.on_screen_text && sc.visual_cue) {
      out.scenes.push(sc); // a genuinely new, complete scene
    }
    // Anything else (incomplete, unidentifiable) is ignored rather than appended.
  });
  out.scenes.sort((a, b) => a.no - b.no);
  return out;
}

// Stock phrases used in the last few scripts, so the writer doesn't repeat them.
const STOCK_PHRASES = [
  'तर यहाँ अर्को interesting कुरा छ', 'वास्तविकता चाहिँ त्यो होइन', 'Simple language मा भन्ने हो भने', 'तर याद गर्नुहोस्',
  'यो कुरा थाहा थियो तपाईंलाई', 'तपाईंलाई के लाग्छ', 'तर कहानी यहीँ सकिँदैन', 'अब twist यहाँ छ', 'तर यो भन्दा रोचक कुरा के भने',
  'यहाँसम्म ठीक छ, तर', 'अनि यहीँनेर धेरैले गल्ती गर्छन्', 'तर एउटा कुरा धेरैलाई थाहा छैन', 'प्रश्न उठ्छ, किन त',
];
export function recentPhrases(limit = 5) {
  const out = join(ROOT, 'output');
  if (!existsSync(out)) return [];
  const scripts = readdirSync(out)
    .map((d) => join(out, d, 'script.json'))
    .filter((f) => existsSync(f))
    .map((f) => ({ f, t: statSync(f).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .slice(0, limit);
  const used = new Set();
  for (const { f } of scripts) {
    try {
      const text = JSON.parse(readFileSync(f, 'utf8')).scenes.map((sc) => sc.narration).join(' ');
      for (const p of STOCK_PHRASES) if (text.includes(p)) used.add(p);
    } catch {}
  }
  return [...used];
}
function recentPhrasesNote() {
  const used = recentPhrases();
  return used.length ? `Recently used phrases (do NOT use these in this script; find fresh wording): ${used.map((p) => `"${p}"`).join(', ')}` : '';
}

// Kept for older callers: everything is now handled by sanitizeScript.
export function repairScript(script) {
  return sanitizeScript(script);
}

function tryJson(text) {
  try { return extractJson(text); } catch { return null; }
}

export function reelId(question, date = new Date()) {
  const d = date.toISOString().slice(0, 10).replaceAll('-', '_');
  return `r_${d}_${slugify(question)}`;
}

/**
 * @param {object} p
 * @param {string} p.id         reel id
 * @param {string} p.question   the reel question
 * @param {string} p.take       Puran's one-line point of view
 * @param {string} [p.pillar]
 * @param {string} [p.facts]    fact sheet from research.js (the writer never searches itself)
 * @param {object} [p.previous]  previous script JSON (for revisions)
 * @param {string[]} [p.feedback] issues to fix (reviewer issues or Puran's note)
 * @param {number} [p.retries]   extra attempts if the JSON fails validation
 */
export async function writeScript({ id, question, take, pillar, facts, previous, feedback = [], retries = 1 }) {
  const brief = [
    `Reel id: ${id}`,
    `Question: ${question}`,
    `Puran's take: ${take}`,
    pillar ? `Pillar: ${pillar}` : 'Pillar: choose the best fit.',
    facts
      ? `Fact sheet (researched for this reel). Base every specific claim, number, date and name on it; skip anything marked UNVERIFIED and anything not in it that you are not highly confident about:\n${facts}`
      : 'Only include claims you are highly confident are true and current; leave out anything that would need a fresh source.',
    '',
    recentPhrasesNote(),
    '',
    'Already published on Puran\'s page (do not repeat their explanations; a one-line reference is fine if it helps):',
    ...loadBank().questions.filter((q) => q.status === 'used').map((q) => `- ${q.question}`),
  ].join('\n');

  const messages = [{ role: 'user', content: brief }];
  if (previous) {
    messages.push({ role: 'assistant', content: JSON.stringify(previous) });
    messages.push({
      role: 'user',
      content: `Revise the script. Keep Puran's take, the language mix and everything that already works. Fix these:\n- ${feedback.join('\n- ')}\n\n${PATCH_RULES}`,
    });
  }

  // The long brand prompt is cached, so repeat calls (revisions, retries) pay ~10% for it.
  const system = buildScriptSystemPrompt();
  let script;
  let result;
  const usage = emptyUsage();
  let lastRaw = '';
  let base = null;
  let lastModel = model();

  // Script writer: Gemini when GEMINI_API_KEY is set (SCRIPT_PROVIDER=claude to switch back),
  // falling back to Claude for this script if Gemini fails.
  let useGemini = geminiReady() && process.env.SCRIPT_PROVIDER !== 'claude';
  const call = async (msgs) => {
    let r;
    if (useGemini) {
      try {
        r = await geminiComplete({ system, messages: msgs, maxTokens: 16000 });
      } catch (e) {
        console.warn(`Gemini failed (${e.message.slice(0, 160)}); writing with Claude instead`);
        useGemini = false;
      }
    }
    r ??= await complete({ system, messages: msgs, model: model(), maxTokens: 16000, cache: true });
    for (const k of Object.keys(usage)) usage[k] += r.usage[k] ?? 0;
    lastModel = r.model;
    return { text: r.text, stop: r.stop };
  };

  for (let attempt = 0; attempt <= retries; attempt++) {
    let { text, stop } = await call(messages);
    let parsed = tryJson(text);
    if (!parsed) {
      lastRaw = text;
      const follow = [
        ...messages,
        { role: 'assistant', content: text.trim() || '(thinking)' },
        { role: 'user', content: `${stop === 'max_tokens' ? 'Your answer was cut off. ' : ''}${previous || base ? 'Now return only the JSON patch, nothing else.' : 'Now return only the complete script JSON object, nothing else.'}` },
      ];
      ({ text } = await call(follow));
      parsed = tryJson(text);
    }
    if (!parsed) {
      lastRaw = text;
      if (attempt < retries) continue;
      const err = new Error(`${lastModel} did not return a script JSON (tried twice).`);
      err.raw = lastRaw;
      err.usage = usage;
      throw err;
    }
    // Revisions come back as a patch (only what changed); merge it into the previous script.
    script = sanitizeScript(previous || base ? applyPatch(sanitizeScript(base ?? previous), parsed) : parsed);
    script.id = id;
    // Keep Puran's own take verbatim; when none was given, keep the one Claude proposed.
    if (take && !/^No take given/.test(take)) script.take = take;
    result = validateScript(script);
    if (result.ok) break;
    // Ask for a fix as a patch on top of what we have, instead of the whole script again.
    base = script;
    messages.push({ role: 'assistant', content: JSON.stringify(script) });
    messages.push({ role: 'user', content: `This JSON failed validation. Fix these:\n- ${result.errors.join('\n- ')}\n\n${PATCH_RULES}` });
  }
  return { script, result, usage, model: lastModel };
}
