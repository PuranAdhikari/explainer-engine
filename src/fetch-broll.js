// Find a fitting stock clip for EVERY scene of a script.
// Usage: node src/fetch-broll.js output/<id> [--scene 4 --skip 1]
//   --scene N --skip K : re-pick scene N, skipping the K best matches (used by the "Swap" button).
//
// How a clip is chosen:
//   1. Search every query of the scene on Pixabay (videos + photos) and, if PEXELS_API_KEY is
//      set, on Pexels too. Drop anything tagged with brands, logos or text.
//   2. Show the best ~10 thumbnails to a vision model (Claude Haiku) together with what the
//      scene says, and let it score how literally each one shows that (0-10).
//   3. Use the best clip that scores 6 or more (videos and 4K preferred). If nothing fits,
//      the scene becomes a clean graphic (big icon + scene text) instead of a random clip.
// Without ANTHROPIC_API_KEY it falls back to tag matching only.
//
// Writes output/<id>/broll/scene-N.(mp4|jpg), broll.json and broll-candidates.json (for swaps).
// Pixabay and Pexels licences: free for commercial use, no attribution required.

import 'dotenv/config';
import { complete } from './llm.js';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './lib.js';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { record } from './usage.js';

// Clips tagged with any of these are skipped (logos, apps, brands, text-heavy).
const BLOCKED = /\b(facebook|instagram|whatsapp|youtube|tiktok|twitter|snapchat|google|apple|iphone|ipad|macbook|samsung|microsoft|windows|amazon|netflix|logo|brand|coca|pepsi|nike|text|word|letters?|flag|politic\w*|religio\w*|church|mosque|temple|bikini|lingerie|alcohol|beer|cigarette|weapon|gun|wallpaper)\b/i;
const STOP = new Set(['a', 'an', 'the', 'of', 'and', 'with', 'in', 'on', 'for', 'to', 'at', 'up', 'close', 'person', 'people']);
// Videos keep the reel moving, so a video that fits reasonably (5+) beats a photo;
// a photo is used only when it fits very well (7+) and no video does.
const MIN_SCORE = 6; // used in swaps
const MIN_VIDEO = 5;
const MIN_IMAGE = 7;
const fits = (c) => c.score >= (c.kind === 'video' ? MIN_VIDEO : MIN_IMAGE);
const EXTRA_SHOTS = Number(process.env.EXTRA_SHOTS ?? 2); // extra clips per scene for faster cuts (short scenes)
// Long scenes get more shots so no single clip stays on screen much longer than ~3.5 s.
const SHOT_SECONDS = 3.5;
const ABSTRACT_EMOJI = /⚖|✅|❌|💭|🤔|❓|❗|✔|✖|🔄|➡|⬆|⬇/u;
const sceneSeconds = (scene) => (scene.narration ?? '').length / 15; // ~15 spoken characters per second
const extraShotsFor = (scene) => Math.min(4, Math.max(EXTRA_SHOTS, Math.ceil(sceneSeconds(scene) / SHOT_SECONDS) - 1));
const JUDGE_MODEL = process.env.VISION_MODEL || 'claude-haiku-5-5';

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: { scene: { type: 'string' }, skip: { type: 'string', default: '0' } },
});
const dir = positionals[0];
if (!dir) {
  console.error('Usage: node src/fetch-broll.js output/<id> [--scene N --skip K]');
  process.exit(1);
}
const PIXABAY = process.env.PIXABAY_API_KEY;
const PEXELS = process.env.PEXELS_API_KEY;
if (!PIXABAY && !PEXELS) {
  console.error('Set PIXABAY_API_KEY (free: pixabay.com/api/docs) and/or PEXELS_API_KEY in .env');
  process.exit(1);
}
// The AI fit check runs on your Claude subscription or the API (see src/llm.js). CLIP_CHECK=off skips it.
const judge = process.env.CLIP_CHECK !== 'off';

const script = JSON.parse(readFileSync(join(dir, 'script.json'), 'utf8'));
const outDir = join(dir, 'broll');
mkdirSync(outDir, { recursive: true });
const mapPath = join(dir, 'broll.json');
const candPath = join(dir, 'broll-candidates.json');
const result = existsSync(mapPath) && opts.scene ? JSON.parse(readFileSync(mapPath, 'utf8')) : {};
const cache = existsSync(candPath) ? JSON.parse(readFileSync(candPath, 'utf8')) : {};
const used = new Set(Object.values(result).flatMap((r) => [r.id, ...(r.extras ?? []).map((e) => e.id)]).filter(Boolean));

// Clips already used in other reels: picked only when no unused clip fits the scene.
const usedElsewhere = new Set();
try {
  const outRoot = join(ROOT, 'output');
  for (const d of readdirSync(outRoot)) {
    if (!d.startsWith('r_') || d === basename(resolve(dir))) continue;
    const f = join(outRoot, d, 'broll.json');
    if (!existsSync(f)) continue;
    for (const r of Object.values(JSON.parse(readFileSync(f, 'utf8')))) {
      if (r?.id) usedElsewhere.add(r.id);
      for (const e of r?.extras ?? []) if (e?.id) usedElsewhere.add(e.id);
    }
  }
} catch { /* no history: nothing to avoid */ }
const freshFirst = (cands) => [...cands.filter((c) => !usedElsewhere.has(c.id)), ...cands.filter((c) => usedElsewhere.has(c.id))];

let searchesOk = 0;
let searchesFailed = 0;

const words = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));

// ---------- sources ----------

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function pixabay(kind, q) {
  if (!PIXABAY) return [];
  const base = kind === 'video' ? 'https://pixabay.com/api/videos/' : 'https://pixabay.com/api/';
  const params = new URLSearchParams({ key: PIXABAY, q, safesearch: 'true', per_page: '20' });
  if (kind === 'image') { params.set('image_type', 'photo'); }
  const hits = (await getJson(`${base}?${params}`)).hits ?? [];
  return hits.filter((h) => !BLOCKED.test(h.tags)).map((h) => {
    if (kind === 'video') {
      const v = [h.videos.large, h.videos.medium].find((x) => x?.url);
      return v && {
        id: `p${h.id}`, kind, url: v.url, width: v.width, height: v.height, duration: h.duration,
        tags: h.tags, thumb: h.videos.medium?.thumbnail || h.videos.small?.thumbnail, page: h.pageURL, user: h.user, src: 'pixabay',
      };
    }
    const s = Math.min(1, 1280 / Math.max(h.imageWidth, h.imageHeight));
    return {
      id: `pi${h.id}`, kind, url: h.largeImageURL, width: Math.round(h.imageWidth * s), height: Math.round(h.imageHeight * s),
      tags: h.tags, thumb: h.webformatURL, page: h.pageURL, user: h.user, src: 'pixabay',
    };
  }).filter(Boolean);
}

async function pexels(kind, q) {
  if (!PEXELS) return [];
  const headers = { Authorization: PEXELS };
  if (kind === 'video') {
    const data = await getJson(`https://api.pexels.com/videos/search?${new URLSearchParams({ query: q, per_page: '15', orientation: 'portrait' })}`, headers);
    return (data.videos ?? []).map((v) => {
      const files = (v.video_files ?? []).filter((f) => f.file_type === 'video/mp4' && f.width).sort((a, b) => b.width * b.height - a.width * a.height);
      const f = files.find((x) => Math.max(x.width, x.height) <= 3840) ?? files[0];
      const tags = (v.url.split('/video/')[1] ?? '').replace(/-\d+\/?$/, '').replace(/-/g, ', ');
      return f && !BLOCKED.test(tags) && {
        id: `x${v.id}`, kind, url: f.link, width: f.width, height: f.height, duration: v.duration,
        tags, thumb: v.image, page: v.url, user: v.user?.name, src: 'pexels',
      };
    }).filter(Boolean);
  }
  const data = await getJson(`https://api.pexels.com/v1/search?${new URLSearchParams({ query: q, per_page: '15' })}`, headers);
  return (data.photos ?? []).filter((p) => !BLOCKED.test(p.alt ?? '')).map((p) => ({
    id: `xi${p.id}`, kind, url: p.src.large2x, width: Math.round(p.width * Math.min(1, 1880 / p.height)), height: Math.min(p.height, 1880),
    tags: p.alt ?? '', thumb: p.src.medium, page: p.url, user: p.photographer, src: 'pexels',
  }));
}

async function gather(scene) {
  const vc = scene.visual_cue;
  const qs = [vc.stock_query, ...(vc.stock_alternatives ?? [])].filter(Boolean);
  const all = [];
  for (const q of qs) {
    for (const [fn, kind] of [[pixabay, 'video'], [pexels, 'video'], [pixabay, 'image'], [pexels, 'image']]) {
      try {
        all.push(...(await fn(kind, q)).map((c) => ({ ...c, q })));
        searchesOk++;
      } catch (e) {
        searchesFailed++;
        console.warn(`  search failed: ${e.message}`);
      }
    }
  }
  const seen = new Set();
  const unique = all.filter((c) => c.thumb && !seen.has(c.id) && seen.add(c.id));
  // Cheap pre-ranking by tag overlap so the judge sees the most promising ones.
  const qWords = [...new Set(qs.flatMap(words))];
  for (const c of unique) {
    const tags = new Set(words(c.tags));
    c.match = qWords.filter((w) => tags.has(w) || [...tags].some((t) => t.startsWith(w) || w.startsWith(t))).length;
    c.sharp = Math.min(c.width, c.height) >= 2160 || (c.height > c.width && c.height >= 1920);
  }
  const vids = unique.filter((c) => c.kind === 'video').sort((a, b) => b.match + (portrait(b) ? 1 : 0) - (a.match + (portrait(a) ? 1 : 0)))
    .slice(0, sceneSeconds(scene) > 7 ? 14 : 9);
  const imgs = unique.filter((c) => c.kind === 'image').sort((a, b) => b.match + (portrait(b) ? 1 : 0) - (a.match + (portrait(a) ? 1 : 0))).slice(0, 3);
  return [...vids, ...imgs];
}

// ---------- judge ----------

// Parse the judge's answer; if the JSON is slightly broken (e.g. a stray quote in
// a "why"), pull the numbers out with a pattern instead of giving up.
function parseJudge(text) {
  const raw = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try {
    return JSON.parse(raw);
  } catch {
    const scores = [...raw.matchAll(/"n"\s*:\s*(\d+)\s*,\s*"score"\s*:\s*(\d+(?:\.\d+)?)/g)].map((m) => ({ n: Number(m[1]), score: Number(m[2]) }));
    if (!scores.length) throw new Error('could not read the scores');
    const emoji = raw.match(/"emoji"\s*:\s*"([^"]+)"/)?.[1] ?? null;
    return { scores, emoji };
  }
}

async function thumbData(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
    if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
    return { type, data: Buffer.from(await res.arrayBuffer()).toString('base64') };
  } catch {
    return null;
  }
}

async function score(scene, cands) {
  if (!judge || !cands.length) {
    for (const c of cands) c.score = Math.min(10, c.match * 3);
    return { emoji: null };
  }
  const prompt = [
      'You pick stock footage for a short Nepali tech explainer reel (vertical video).',
      `What this scene says (Nepali): ${scene.narration}`,
      `On-screen text: ${scene.on_screen_text}`,
      `Wanted visual: ${scene.visual_cue.description ?? ''} (search: ${scene.visual_cue.stock_query})`,
      '',
      `Below are the candidate thumbnails, numbered in order. Score each 0-10 for how clearly a viewer would connect it to what the scene says.`,
      '10 = shows exactly that action/object. 6 = clearly related and natural. 3 = only loosely related (e.g. generic "technology" for a payment scene). 0 = unrelated or misleading (e.g. sand for "sticker", motocross for "delivery rider").',
      'Score 0 if it shows readable brand logos, app names, foreign banknotes, or text as the main subject. Prefer South Asian (Nepali/Indian) people and settings: add +1 when people in it look South Asian, and -1 when the people are clearly from elsewhere and the scene is about everyday life in Nepal.',
      'Score 2 or less if it contradicts the facts of the scene: wrong device (a TV or computer when the scene says phone), wrong geography (snow mountains for a seaport, Kolkata or the flat Terai), wrong place or season.',
      'The reel is vertical (9:16). When two clips fit equally, the vertical one is better.',
      'Also suggest one emoji that shows a concrete object named in the narration (📱 for a phone, 🏦 for a bank, never 📺 for a phone) for use if no clip fits.',
      'Never a symbol for an abstract idea (no ⚖️ for comparing, no ✅/❌, no 💭): ⚖️ only if the scene is about law or court.',
      'Keep each "why" under 10 words and do not use double quotes inside it.',
      'Reply with JSON only: {"scores":[{"n":1,"score":7,"why":"..."}],"emoji":"🔒"}',
  ];
  const shown = [];
  const images = [];
  for (const c of cands) {
    const img = await thumbData(c.thumb);
    if (!img) { c.score = 0; continue; }
    shown.push(c);
    images.push(img);
  }
  prompt.push('', `Candidates: ${shown.map((c, i) => `#${i + 1} ${c.kind}`).join(', ')}.`);
  try {
    const r = await complete({ system: 'You score stock footage thumbnails for relevance. Reply with JSON only.', messages: [{ role: 'user', content: prompt.join('\n') }], model: JUDGE_MODEL, maxTokens: 1500, images });
    record(dir, 'clip check', r.model, r.usage);
    const json = parseJudge(r.text);
    for (const s of json.scores ?? []) {
      const c = shown[s.n - 1];
      if (c) { c.score = Number(s.score) || 0; c.why = s.why; }
    }
    for (const c of cands) c.score ??= 0;
    return { emoji: json.emoji ?? null };
  } catch (e) {
    console.warn(`  vision check failed (${e.message.slice(0, 120)}), using tag matching`);
    for (const c of cands) c.score = Math.min(10, c.match * 3);
    return { emoji: null };
  }
}

// Final order: relevance first; among equals prefer video, then sharp/4K, then a sensible length.
const portrait = (c) => c.height > c.width;
const rankValue = (c) => c.score * 10 + (c.kind === 'video' ? 30 : 0) + (portrait(c) ? 9 : 0) + (c.sharp ? 3 : 0) + (c.duration >= 6 && c.duration <= 30 ? 1 : 0);

async function candidatesFor(scene) {
  const key = `${scene.no}:${scene.visual_cue.stock_query}`;
  if (cache[key]) return cache[key];
  const cands = await gather(scene);
  const { emoji } = await score(scene, cands);
  cache[key] = { emoji, list: cands.sort((a, b) => rankValue(b) - rankValue(a)) };
  writeFileSync(candPath, JSON.stringify(cache, null, 2));
  return cache[key];
}

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
}

// Saved download links expire after a while. Search again (free, no AI) and
// update the links of the clips we already scored, keeping their scores.
const refreshed = new Set();
async function refreshLinks(scene, entry) {
  if (refreshed.has(scene.no)) return;
  refreshed.add(scene.no);
  const fresh = await gather(scene);
  const byId = new Map(fresh.map((c) => [c.id, c]));
  for (const c of entry.list) {
    const f = byId.get(c.id);
    if (f) { c.url = f.url; c.thumb = f.thumb; }
  }
  writeFileSync(candPath, JSON.stringify(cache, null, 2));
  console.log(`  refreshed expired links for scene ${scene.no}`);
}

// Download a candidate; if its link expired, refresh links once and retry.
async function fetchClip(scene, entry, c, file) {
  try {
    await download(c.url, file);
  } catch (e) {
    if (!/failed (400|403|404|410)/.test(e.message)) throw e;
    await refreshLinks(scene, entry);
    await download(c.url, file);
  }
}

// ---------- main ----------

const skip = Number(opts.skip);
// Scenes with an animated diagram need no clip.
const scenes = (opts.scene ? script.scenes.filter((s) => String(s.no) === opts.scene) : script.scenes).filter((s) => !s.diagram);
for (const scene of scenes) {
  // Our own footage or screenshots (visual_cue.local_file) are used as they are, with no stock search.
  const local = scene.visual_cue?.local_file;
  if (local) {
    const src = join(ROOT, local);
    if (existsSync(src)) {
      const ext = extname(src).toLowerCase();
      const kind = ['.mp4', '.mov', '.webm'].includes(ext) ? 'video' : 'image';
      const f = `scene-${scene.no}${ext}`;
      copyFileSync(src, join(outDir, f));
      // Size (for fill vs. band layout); ffprobe reads images and videos. Unknown size = fill.
      const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src], { encoding: 'utf8' });
      const [width, height] = String(probe.stdout ?? '').trim().split(',').map(Number);
      result[scene.no] = { type: kind, file: `broll/${f}`, query: `own: ${local}`, local: true, width: width || undefined, height: height || undefined, extras: [] };
      console.log(`scene ${scene.no} (${scene.beat}): own ${kind} ${local}`);
      continue;
    }
    console.warn(`  scene ${scene.no}: ${local} not found, searching stock instead`);
  }
  if (opts.scene && result[scene.no]) for (const id of [result[scene.no].id, ...(result[scene.no].extras ?? []).map((e) => e.id)]) used.delete(id);
  const entry = await candidatesFor(scene);
  const { emoji, list } = entry;
  // Re-sort cached lists with the current ranking (video first).
  list.sort((a, b) => rankValue(b) - rankValue(a));
  // Fitting clips, ones not used in earlier reels first.
  const good = freshFirst(list.filter((c) => fits(c) && !used.has(c.id)));
  // Swapping: walk down the good ones, then the rest, then a graphic.
  const pool = opts.scene ? [...good, ...freshFirst(list.filter((c) => !fits(c) && c.score >= 4 && !used.has(c.id)))] : good;
  // Take the first candidate (after `skip`) that downloads; skip any that fail.
  let pick = null;
  let file = null;
  for (const c of pool.slice(skip)) {
    const f = `scene-${scene.no}.${c.kind === 'video' ? 'mp4' : 'jpg'}`;
    try {
      await fetchClip(scene, entry, c, join(outDir, f));
      pick = c;
      file = f;
      break;
    } catch (e) {
      console.warn(`  skipping a clip for scene ${scene.no}: ${e.message}`);
    }
  }
  if (!pick) {
    const lawScene = /कानून|अदालत|मुद्दा|court|law/i.test(scene.narration ?? '');
    const icon = !emoji || (ABSTRACT_EMOJI.test(emoji) && !lawScene) ? (scene.diagram?.nodes?.[0]?.icon ?? '💡') : emoji;
    result[scene.no] = { type: 'graphic', emoji: icon };
    console.log(`scene ${scene.no} (${scene.beat}): no fitting clip — using a graphic ${icon}`);
    continue;
  }
  used.add(pick.id);
  result[scene.no] = {
    id: pick.id, type: pick.kind, file: `broll/${file}`, query: pick.q, width: pick.width, height: pick.height,
    tags: pick.tags, score: pick.score, why: pick.why ?? null, thumbnail: pick.thumb, source: pick.page, user: pick.user, site: pick.src,
    // Icon for a short graphic cut in long scenes that have too few clips.
    emoji: emoji && !ABSTRACT_EMOJI.test(emoji) ? emoji : (scene.diagram?.nodes?.[0]?.icon ?? null),
  };
  console.log(`scene ${scene.no} (${scene.beat}): ${pick.src} ${pick.kind} ${pick.width}x${pick.height} score ${pick.score}${usedElsewhere.has(pick.id) ? ' (also used in an earlier reel: nothing unused fit)' : ''} — ${pick.why ?? pick.tags}`);

  // Extra shots so the scene can cut every 2–3 seconds (only clips that also fit well).
  const extras = [];
  for (const c of good.filter((x) => x.id !== pick.id && !used.has(x.id) && !usedElsewhere.has(x.id) && (x.kind === 'video' || pick.kind === 'image')).slice(0, extraShotsFor(scene))) {
    const f = `scene-${scene.no}-${String.fromCharCode(98 + extras.length)}.${c.kind === 'video' ? 'mp4' : 'jpg'}`;
    try {
      await fetchClip(scene, entry, c, join(outDir, f));
      used.add(c.id);
      extras.push({ id: c.id, type: c.kind, file: `broll/${f}`, width: c.width, height: c.height, score: c.score, why: c.why ?? null, source: c.page, site: c.src });
    } catch (e) {
      console.warn(`  extra shot failed: ${e.message}`);
    }
  }
  result[scene.no].extras = extras;
  if (extras.length) console.log(`  + ${extras.length} more shot(s) for faster cuts`);
}

if (searchesOk === 0 && searchesFailed > 0) {
  console.error('Every stock search failed (no internet, or a wrong API key?). Nothing was changed.');
  process.exit(1);
}
writeFileSync(mapPath, JSON.stringify(result, null, 2));
console.log(`-> ${mapPath}`);
