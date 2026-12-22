// Check the ElevenLabs setup before spending credits.
// Usage: npm run check-voice
// Verifies the API key, that the voice clone exists, which v4 model IDs your
// account has (and whether they list Nepali), and your remaining credits.

import 'dotenv/config';

const { ELEVENLABS_API_KEY: key, ELEVENLABS_VOICE_ID: voiceId, ELEVENLABS_MODEL_ID: modelId = 'eleven_v4' } = process.env;
const api = (path) => fetch(`https://api.elevenlabs.io${path}`, { headers: { 'xi-api-key': key } });
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => console.log(`  ✗ ${m}`);

if (!key) {
  bad('ELEVENLABS_API_KEY is missing in .env');
  process.exit(1);
}

console.log('\nAPI key');
const sub = await api('/v1/user/subscription');
if (sub.status === 401) { bad('key rejected (401) — check ELEVENLABS_API_KEY'); process.exit(1); }
if (sub.ok) {
  const s = await sub.json();
  ok(`works — plan: ${s.tier}, credits used ${s.character_count?.toLocaleString()} of ${s.character_limit?.toLocaleString()}`);
} else {
  ok(`works (credit balance not readable: ${sub.status}; give the key "User" access to see it)`);
}

console.log('\nVoice');
if (!voiceId) {
  bad('ELEVENLABS_VOICE_ID is missing in .env (Voices → ⋮ next to your clone → Copy voice ID)');
} else {
  const v = await api(`/v1/voices/${voiceId}`);
  if (v.ok) ok(`found: "${(await v.json()).name}"`);
  else bad(`voice ${voiceId} not found (${v.status}) — check ELEVENLABS_VOICE_ID`);
}

console.log('\nModels');
const m = await api('/v1/models');
if (!m.ok) {
  bad(`could not list models (${m.status}); give the key "Models" access`);
} else {
  const models = await m.json();
  const v4 = models.filter((x) => /v4/i.test(x.model_id) || /v4/i.test(x.name));
  for (const x of v4.length ? v4 : models) {
    const langs = (x.languages ?? []).map((l) => l.language_id);
    const nepali = langs.includes('ne') ? 'Nepali ✓' : langs.length ? 'Nepali not listed' : 'languages not listed';
    console.log(`  - ${x.model_id}  (${x.name}) — TTS: ${x.can_do_text_to_speech ? 'yes' : 'no'}, ${nepali}`);
  }
  const chosen = models.find((x) => x.model_id === modelId);
  if (chosen) ok(`ELEVENLABS_MODEL_ID="${modelId}" exists on your account`);
  else bad(`ELEVENLABS_MODEL_ID="${modelId}" not found — use one of the IDs above`);
}
console.log('');
