import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Ajv from 'ajv/dist/2020.js';

// REELS_ROOT lets the end-to-end test run against a throwaway copy of the project data.
export const ROOT = process.env.REELS_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');

export function readText(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

export function loadExamples() {
  const dir = join(ROOT, 'brand', 'examples');
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f, i) => `### Example ${i + 1}\n\n${readFileSync(join(dir, f), 'utf8').trim()}`)
    .join('\n\n');
}

export function buildScriptSystemPrompt() {
  return readText('prompts/script-system.md').replace('{{EXAMPLES}}', loadExamples());
}

let validator;
export function validateScript(script) {
  if (!validator) {
    const ajv = new Ajv({ allErrors: true, strict: false });
    validator = ajv.compile(JSON.parse(readText('schema/script.schema.json')));
  }
  const ok = validator(script);
  const errors = ok ? [] : validator.errors.map((e) => `${e.instancePath || '(root)'} ${e.message}`);
  // Content checks the schema can't express.
  const chars = narration(script).length;
  const max = script.max_chars ?? 900; // a longer one-off reel can set max_chars
  if (chars > max) errors.push(`narration is ${chars} characters; max ${max}${max === 900 ? ' (target 700–850)' : ''}`);
  if (chars < 600) errors.push(`narration is ${chars} characters; min 600 (target 700–850)`);
  const beats = (script.scenes ?? []).map((s) => s.beat);
  for (const b of ['question', 'reveal', 'mechanism', 'takeaway', 'action_question']) {
    if (!beats.includes(b)) errors.push(`missing beat: ${b}`);
  }
  for (const tag of ['#TechExplained', '#NepaliTech']) {
    for (const p of ['facebook', 'instagram', 'tiktok']) {
      if (script.hashtags?.[p] && !script.hashtags[p].includes(tag)) errors.push(`hashtags.${p} missing ${tag}`);
    }
  }
  return { ok: errors.length === 0, errors, chars };
}

export function narration(script) {
  return (script.scenes ?? []).map((s) => s.narration).join(' ');
}

export function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('No JSON object found in model output');
  return JSON.parse(text.slice(start, end + 1));
}

export function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'reel';
}
