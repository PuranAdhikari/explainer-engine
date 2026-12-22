// Narrate an approved script with the ElevenLabs voice clone (Eleven v4).
// Usage: node src/tts.js output/<id>/script.json
// Writes voice.mp3, voice.alignment.json and voice.text.txt next to the script.
//
// Tries the Text to Speech "with-timestamps" endpoint first. If that endpoint
// rejects the model (ElevenLabs documents Eleven v4 for Text to Dialogue),
// it falls back to Text to Dialogue "with-timestamps" with a single speaker.

import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { narration } from './lib.js';
import { normalizeForTTS, loadDictionary, tagQuestions, stripTags } from './normalize.js';
import { learnPhrases } from './phrases.js';
import { complete } from './llm.js';
import { record } from './usage.js';

const scriptPath = process.argv[2];
if (!scriptPath) {
  console.error('Usage: node src/tts.js output/<id>/script.json');
  process.exit(1);
}

const { ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID, ELEVENLABS_MODEL_ID = 'eleven_v4' } = process.env;
if (!ELEVENLABS_API_KEY || !ELEVENLABS_VOICE_ID) {
  console.error('Set ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID in .env (check with: npm run check-voice)');
  process.exit(1);
}

const script = JSON.parse(readFileSync(scriptPath, 'utf8'));
const dir = dirname(scriptPath);
// Long English phrases -> Devanagari (saved, reused, editable with /say in Telegram).
const learned = await learnPhrases(narration(script), { complete, record: (r) => record(dir, 'phrases', r.model, r.usage) });
for (const [k, v] of Object.entries(learned)) console.log(`Pronunciation: "${k}" -> ${v}`);
const spoken = normalizeForTTS(narration(script), loadDictionary());
// Nepali questions carry the question tone across the whole sentence, not just the last word.
// Eleven v4 audio tags ([...]) direct the delivery of the words after them and aren't spoken.
// QUESTION_TAG=off in .env turns this off.
const text = process.env.QUESTION_TAG === 'off' ? spoken : tagQuestions(spoken);
// Same settings that sounded right in the manual test; tweak here, not per reel.
// Steadier delivery: higher stability and no style exaggeration, so single words
// (often English ones) don't suddenly come out louder or more dramatic.
const voice_settings = {
  stability: Number(process.env.VOICE_STABILITY ?? 0.65),
  similarity_boost: 0.8,
  style: Number(process.env.VOICE_STYLE ?? 0),
  use_speaker_boost: true,
};
const headers = { 'xi-api-key': ELEVENLABS_API_KEY, 'Content-Type': 'application/json' };
const BASE = 'https://api.elevenlabs.io/v1';

async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  return { res, body: res.ok ? await res.json() : await res.text() };
}

let route = 'text-to-speech';
let r = await post(`${BASE}/text-to-speech/${ELEVENLABS_VOICE_ID}/with-timestamps?output_format=mp3_44100_128`, {
  text, model_id: ELEVENLABS_MODEL_ID, voice_settings,
});

if (!r.res.ok && r.res.status !== 401 && /model/i.test(String(r.body))) {
  console.warn(`Text to Speech rejected ${ELEVENLABS_MODEL_ID} (${r.res.status}); trying Text to Dialogue...`);
  route = 'text-to-dialogue';
  r = await post(`${BASE}/text-to-dialogue/with-timestamps?output_format=mp3_44100_128`, {
    inputs: [{ text, voice_id: ELEVENLABS_VOICE_ID }], model_id: ELEVENLABS_MODEL_ID,
  });
}

if (!r.res.ok) {
  console.error(`ElevenLabs error ${r.res.status} (${route}): ${r.body}`);
  if (/model/i.test(String(r.body))) console.error('Hint: run `npm run check-voice` to see the model IDs your account has.');
  if (r.res.status === 401) console.error('Hint: check ELEVENLABS_API_KEY in .env.');
  process.exit(1);
}

const data = r.body;
const rawAlignment = data.alignment ?? data.normalized_alignment;
const alignment = stripTags(rawAlignment);
if (!data.audio_base64 || !alignment?.characters) {
  console.error(`Unexpected ElevenLabs response (${route}); keys: ${Object.keys(data).join(', ')}`);
  process.exit(1);
}
writeFileSync(join(dir, 'voice.mp3'), Buffer.from(data.audio_base64, 'base64'));
writeFileSync(join(dir, 'voice.alignment.json'), JSON.stringify(alignment, null, 2));
writeFileSync(join(dir, 'voice.text.txt'), spoken);

const ends = alignment.character_end_times_seconds ?? [];
const seconds = ends.length ? ends[ends.length - 1].toFixed(1) : '?';
console.log(`Narrated ${text.length} characters (${seconds} s) via ${route} / ${ELEVENLABS_MODEL_ID} -> ${join(dir, 'voice.mp3')}`);
