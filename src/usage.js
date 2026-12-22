// Token and cost tracking. Every model call adds a row to output/<id>/usage.json
// and to output/usage-log.jsonl (for /cost). Prices are USD per million tokens
// from platform.claude.com/docs/en/about-claude/pricing (Dec 2026); override with
// PRICE_<FAMILY>_IN / _OUT in .env if they change.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.js';

const BASE = {
  sonnet: { in: 2, out: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  haiku: { in: 0.1, out: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};
const SEARCH_USD = 0.01; // $10 per 1,000 web searches

function priceFor(model = '') {
  const fam = /haiku/i.test(model) ? 'haiku' : 'sonnet';
  const p = { ...BASE[fam] };
  const env = (k) => Number(process.env[`PRICE_${fam.toUpperCase()}_${k}`]);
  if (env('IN')) p.in = env('IN');
  if (env('OUT')) p.out = env('OUT');
  return p;
}

export const emptyUsage = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, searches: 0 });

// Add an Anthropic response's usage into a running total.
export function addAnthropic(total, u) {
  if (!u) return total;
  total.input += u.input_tokens ?? 0;
  total.output += u.output_tokens ?? 0;
  total.cacheWrite += u.cache_creation_input_tokens ?? 0;
  total.cacheRead += u.cache_read_input_tokens ?? 0;
  total.searches += u.server_tool_use?.web_search_requests ?? 0;
  return total;
}

export function costOf(model, u) {
  if (/^gpt|openai/i.test(model)) return 0; // shown as tokens only; billed by OpenAI
  // Gemini: free on the free tier (a key from a project without billing). With GEMINI_TIER=paid, the
  // Hydrogen list price (Dec 2026): $1.50 in / $7.50 out per million tokens; PRICE_GEMINI_IN/OUT override.
  if (/gemini/i.test(model) && process.env.GEMINI_TIER !== 'paid') return 0;
  if (/gemini/i.test(model)) return (u.input * (Number(process.env.PRICE_GEMINI_IN) || 1.5) + u.output * (Number(process.env.PRICE_GEMINI_OUT) || 7.5)) / 1e6;
  if (/^subscription:/.test(model)) return 0; // covered by the Claude subscription (counts toward its usage limits)
  const p = priceFor(model);
  return (u.input * p.in + u.output * p.out + u.cacheWrite * p.cacheWrite + u.cacheRead * p.cacheRead) / 1e6 + u.searches * SEARCH_USD;
}

export function record(dir, step, model, u) {
  const row = { at: new Date().toISOString(), step, model, ...u, usd: Number(costOf(model, u).toFixed(5)) };
  if (dir) {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, 'usage.json');
    const rows = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : [];
    rows.push(row);
    writeFileSync(p, JSON.stringify(rows, null, 2));
  }
  mkdirSync(join(ROOT, 'output'), { recursive: true });
  appendFileSync(join(ROOT, 'output', 'usage-log.jsonl'), `${JSON.stringify({ reel: dir ? dir.split(/[\\/]/).pop() : null, ...row })}\n`);
  return row;
}

export function reelCost(dir) {
  const p = join(dir, 'usage.json');
  if (!existsSync(p)) return 0;
  return JSON.parse(readFileSync(p, 'utf8')).reduce((s, r) => s + (r.usd ?? 0), 0);
}

// Spend for a month ('2026-12'), with a per-step breakdown.
export function monthCost(month = new Date().toISOString().slice(0, 7)) {
  const p = join(ROOT, 'output', 'usage-log.jsonl');
  const out = { month, usd: 0, reels: new Set(), steps: {}, searches: 0 };
  if (!existsSync(p)) return { ...out, reels: 0 };
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    if (!r.at.startsWith(month)) continue;
    out.usd += r.usd ?? 0;
    out.searches += r.searches ?? 0;
    out.steps[r.step] = (out.steps[r.step] ?? 0) + (r.usd ?? 0);
    if (r.reel) out.reels.add(r.reel);
  }
  return { ...out, reels: out.reels.size };
}

export const usd = (n) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
