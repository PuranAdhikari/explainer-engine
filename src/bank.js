// Curiosity Bank: pick today's question options and mark questions as used.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.js';

const BANK = join(ROOT, 'brand', 'curiosity-bank.json');
// Only questions that matter to people in Nepal (1-10) are offered.
export const NEPAL_MIN = 7;

export function loadBank() {
  return JSON.parse(readFileSync(BANK, 'utf8'));
}

export function saveBank(bank) {
  writeFileSync(BANK, JSON.stringify(bank, null, 2) + '\n');
}

// Best-scoring new questions, skipping the pillars of the last few reels so the
// mix stays balanced, and allowing at most one career reel per 7 days.
// pillarBoost: { pillar: points } from view counts (see pillarBoostFromViews), added to the ranking.
// Timely questions (from the daily news check) get a bonus while they're fresh.
// Key things a question is about (QR, OTP, eSewa, YouTube...). Two questions that share
// one are about the same subject even when worded differently.
const BRANDS = /\b(esewa|khalti|fonepay|connectips|ncell|ntc|nta|youtube|chatgpt|google|gmail|facebook|messenger|viber|whatsapp|instagram|tiktok|pathao|indrive|daraz|chrome|wi-?fi|bluetooth|android|iphone|password|cookies?|incognito|vpn|5g|4g|sim)\b/gi;
export function keyTerms(question) {
  const acr = question.match(/\b[A-Z][A-Z0-9]{1,5}\b/g) ?? [];
  const brands = question.match(BRANDS) ?? [];
  return new Set([...acr, ...brands].map((t) => t.toLowerCase().replace('wi-fi', 'wifi')));
}

// Questions used in the last `days` days that share a key term with q.
export function recentOverlap(q, questions, days = 30, now = Date.now()) {
  const mine = keyTerms(q.question);
  return questions.filter((u) => u.id !== q.id && ['used', 'drafted'].includes(u.status)
    && (!u.used_on || now - Date.parse(u.used_on) < days * 864e5)
    && [...keyTerms(u.question)].some((t) => mine.has(t)));
}

export function rank(q, pillarBoost = {}, now = Date.now()) {
  const fresh = q.timely_until && Date.parse(q.timely_until) > now ? 8 : 0;
  return q.score + q.nepal + (pillarBoost[q.pillar] ?? 0) + fresh;
}

export function pickOptions({ count = 3, recentPillars = [], careerUsedThisWeek = false, pillarBoost = {} } = {}) {
  const bank = loadBank();
  const fresh = bank.questions
    .filter((q) => q.status === 'new' && (q.nepal ?? 0) >= NEPAL_MIN)
    .filter((q) => !(q.pillar === 'career' && careerUsedThisWeek))
    // Same subject as a recent reel (e.g. another QR question): pushed well down the list.
    .map((q) => ({ q, r: rank(q, pillarBoost) - (recentOverlap(q, bank.questions).length ? 25 : 0) }))
    .sort((a, b) => b.r - a.r)
    .map((x) => x.q);
  const picked = [];
  const pillars = new Set(recentPillars.slice(-3));
  for (const q of fresh) {
    if (picked.length >= count) break;
    if (pillars.has(q.pillar)) continue;
    picked.push(q);
    pillars.add(q.pillar);
  }
  // Not enough variety left: fill with the best remaining.
  for (const q of fresh) {
    if (picked.length >= count) break;
    if (!picked.includes(q)) picked.push(q);
  }
  return picked;
}

export function setStatus(id, status, extra = {}) {
  const bank = loadBank();
  const q = bank.questions.find((x) => x.id === id);
  if (!q) throw new Error(`question ${id} not in the bank`);
  // A question that was dropped (e.g. as a duplicate) is never put back automatically.
  if (status === 'new' && q.status === 'dropped' && !extra.force) return q;
  delete extra.force;
  Object.assign(q, { status }, extra);
  saveBank(bank);
  return q;
}

export function getQuestion(id) {
  return loadBank().questions.find((x) => x.id === id);
}

// ---- duplicate check ----
const STOP = new Set(('a an the is are do does did can could will would why how what which who where when your you my me i it its '
  + 'to of in on for and or with from by at as be really actually secretly so so much many more most just still').split(' '));
const stem = (w) => w.replace(/(ing|ers|er|es|s|ed)$/, '');
const words = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem));

// Questions already published or in progress that look like `question`.
export function findSimilar(question, { statuses = ['used', 'drafted'], threshold = 0.5 } = {}) {
  const a = words(question);
  return loadBank().questions
    .filter((q) => statuses.includes(q.status))
    .map((q) => {
      const b = words(q.question);
      const shared = [...a].filter((w) => b.has(w)).length;
      const score = shared / Math.max(1, Math.min(a.size, b.size));
      return { q, score, shared };
    })
    .filter((m) => m.shared >= 2 && m.score >= threshold)
    .sort((x, y) => y.score - x.score)
    .map((m) => m.q);
}

// Turn view counts into ranking points per pillar: pillars that beat the average
// get up to +6, weaker ones down to -4. Needs at least 2 reels in a pillar to count.
export function pillarBoostFromViews(reels) {
  const withViews = reels.filter((r) => r.pillar && Number(r.views) > 0);
  if (withViews.length < 4) return {};
  const avg = withViews.reduce((s, r) => s + Number(r.views), 0) / withViews.length;
  const by = {};
  for (const r of withViews) (by[r.pillar] ??= []).push(Number(r.views));
  const boost = {};
  for (const [p, v] of Object.entries(by)) {
    if (v.length < 2) continue;
    const ratio = v.reduce((a, b) => a + b, 0) / v.length / avg;
    boost[p] = Math.round(Math.max(-4, Math.min(6, (ratio - 1) * 8)));
  }
  return boost;
}
