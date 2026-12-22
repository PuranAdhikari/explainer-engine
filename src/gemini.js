// Google Gemini (Gemini API, models.generateContent) for writing scripts.
// GEMINI_API_KEY in .env turns it on; GEMINI_MODEL picks the model (default gemini-4-hydrogen).
// Same return shape as complete() in llm.js: { text, usage, model, stop }.
import 'dotenv/config';
import { emptyUsage } from './usage.js';

export const geminiModel = () => process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
export const geminiReady = () => Boolean(process.env.GEMINI_API_KEY);

export async function geminiComplete({ system, messages, model = geminiModel(), maxTokens = 16000 }) {
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: maxTokens },
  };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let res;
  for (let attempt = 0; attempt < 3; attempt++) {
    res = await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok || ![429, 500, 502, 503, 504].includes(res.status)) break;
    await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
  }
  if (!res.ok) throw new Error(`Gemini ${model} error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
  const u = data.usageMetadata ?? {};
  const usage = emptyUsage();
  usage.input = u.promptTokenCount ?? 0;
  usage.output = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
  usage.cacheRead = u.cachedContentTokenCount ?? 0;
  const stop = cand?.finishReason === 'MAX_TOKENS' ? 'max_tokens' : (cand?.finishReason ?? 'stop').toLowerCase();
  if (!text && cand?.finishReason && cand.finishReason !== 'STOP') throw new Error(`Gemini returned no text (${cand.finishReason})`);
  return { text, usage, model, stop };
}
