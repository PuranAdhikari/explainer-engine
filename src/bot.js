// Telegram bot: the daily control panel for the reels pipeline.
// Run: npm run bot   (keep it running; it schedules itself)
//
// Daily flow (all from your phone):
//   1. At DAILY_TIME the bot picks today's question from the Curiosity Bank itself
//      (AUTO_PICK=true, the default) and lets Claude choose the take.
//      With AUTO_PICK=false it sends 3 options and you pick + give a take.
//   2. (manual mode only) You tap one and send your one-line take.
//   3. Claude writes the script, a second model reviews it (max 2 revisions),
//      and you get the script with buttons: Approve / Rewrite / Reject.
//   4. On approve: voice -> stock clips -> render. You get the cover, the reel and
//      ready-to-paste captions, with buttons: Approve / Swap a clip / Re-voice / Reject.
//   5. On approve: the question is marked used. At POST_REMINDER_TIME (12:00) you get the
//      posting pack (cover, full-quality reel, captions) to schedule for 6 PM yourself.
//
// Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (the bot tells you yours on /start), DAILY_TIME=08:00, AUTO_PICK=true

import 'dotenv/config';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bot, InlineKeyboard, InputFile } from 'grammy';
import { ROOT, narration, validateScript } from './lib.js';
import { findSimilar, getQuestion, loadBank, pickOptions, pillarBoostFromViews, saveBank, setStatus } from './bank.js';
import { careerUsedThisWeek, jobDir, listJobs, loadJob, loadState, recentPillars, saveJob, saveState } from './jobs.js';
import { renderMarkdown } from './render-md.js';
import { reelId, writeScript } from './write-script.js';
import { readDict, addTerms, removeTerm } from './phrases.js';
import { sanitizeScript } from './sanitize.js';
import { accountInfo, cloudflaredInstalled, instagramReady, publishReel, refreshTokenIfDue, setToken } from './instagram.js';
import { captionText } from './pack.js';
import { reviewLoop } from './review.js';
import { telegramVideo } from './preview.js';
import { sendCaptions as sendCaptionsTo, sendPack } from './pack.js';
import { researchFacts } from './research.js';
import { monthCost, record, reelCost, usd } from './usage.js';
import { usingSubscription } from './llm.js';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT = process.env.TELEGRAM_CHAT_ID;
const DAILY_TIME = process.env.DAILY_TIME || '08:00';
const RESEARCH = process.env.SCRIPT_RESEARCH !== 'false';
const AUTO_PICK = process.env.AUTO_PICK !== 'false';
const REMINDER_TIME = process.env.POST_REMINDER_TIME || '12:00';
const POST_AT = process.env.POST_AT || '6:00 PM';

if (!TOKEN) {
  console.error('Set TELEGRAM_BOT_TOKEN in .env (create a bot with @BotFather in Telegram).');
  process.exit(1);
}

const bot = new Bot(TOKEN);
const today = () => new Date().toLocaleDateString('en-CA');
const nowHHMM = () => new Date().toTimeString().slice(0, 5);
// POST_AT ('6:00 PM') as 24-hour 'HH:MM' for automatic posting.
const POST_HHMM = (() => {
  const m = POST_AT.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return '18:00';
  let h = Number(m[1]) % 12 + (/pm/i.test(m[3] ?? '') ? 12 : 0);
  if (!m[3] && Number(m[1]) >= 12) h = Number(m[1]);
  return `${String(h).padStart(2, '0')}:${m[2] ?? '00'}`;
})();
// Next POST_HHMM from now: today if it hasn't passed, otherwise tomorrow.
function nextPostTime() {
  const [h, mi] = POST_HHMM.split(':').map(Number);
  const d = new Date();
  d.setHours(h, mi, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d;
}
const whenText = (d) => `${d.toLocaleDateString('en-CA') === today() ? 'today' : 'tomorrow'} at ${POST_AT}`;
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---------- helpers ----------

// Never write the bot token to the log (network errors include the request URL).
for (const m of ['log', 'warn', 'error']) {
  const orig = console[m].bind(console);
  console[m] = (...args) => orig(...args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.stack ?? a.message}` : a))
    .map((a) => (typeof a === 'string' ? a.replace(/bot\d+:[\w-]+/g, 'bot<token>') : a)));
}

// Retry Telegram calls through short network drops (Wi-Fi hiccups, the Mac waking up).
async function withRetry(fn, tries = 5) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const transient = /Network request|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|429|502|503|504/i.test(String(err?.message ?? err));
      if (!transient || i >= tries) throw err;
      await new Promise((r) => setTimeout(r, Math.min(30_000, 2000 * 2 ** (i - 1))));
    }
  }
}

async function say(text, extra = {}) {
  if (!CHAT) return;
  const parts = [];
  for (let s = String(text); s.length; s = s.slice(3900)) parts.push(s.slice(0, 3900));
  for (let i = 0; i < parts.length; i++) {
    await withRetry(() => bot.api.sendMessage(CHAT, parts[i], i === parts.length - 1 ? extra : {}));
  }
}

// One long task at a time (script writing, rendering), in order.
let queue = Promise.resolve();
function enqueue(label, fn) {
  queue = queue.then(fn).catch(async (err) => {
    console.error(`[${label}]`, err);
    await say(`⚠️ ${label} failed:\n${String(err.message ?? err).slice(0, 1500)}`).catch(() => {});
  });
  return queue;
}
// Resolves when every queued task (including ones queued by other tasks) has finished. Used by tests.
export { postInstagram, dueInstagram, nextPostTime, POST_HHMM, nextFreeSlot, scheduleJob };
export async function idle() {
  let last;
  do { last = queue; await last; } while (last !== queue);
}

// Child processes the bot started (renders, the Chrome scheduler), so "/restart now" can stop them.
const children = new Set();
const track = (p) => { children.add(p); p.on('close', () => children.delete(p)); return p; };

function run(args) {
  return new Promise((resolve) => {
    const p = track(spawn(process.execPath, args, { cwd: ROOT }));
    let out = '';
    p.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    p.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
    p.on('close', (code) => resolve({ code, out }));
  });
}

function setAwaiting(awaiting) {
  const s = loadState();
  s.awaiting = awaiting;
  saveState(s);
}

// ---------- step 1: ideas ----------

async function sendIdeas({ more = false } = {}) {
  const state = loadState();
  // "3 others" skips every question already shown since the list was first opened
  // (it used to skip only the 3 on screen, so it swapped between the same two sets).
  const seen = more ? [...(state.ideasSeen ?? state.options ?? [])] : [];
  const all = pickOptions({ count: 1000, recentPillars: recentPillars(), careerUsedThisWeek: careerUsedThisWeek(), pillarBoost: viewBoost() });
  if (!all.length) return say('The Curiosity Bank has no new questions left. Add some to brand/curiosity-bank.json.');
  let options = all.filter((q) => !seen.includes(q.id)).slice(0, 3);
  let wrapped = false;
  if (!options.length) { options = all.slice(0, 3); seen.length = 0; wrapped = true; } // went through all of them: start again
  state.options = options.map((q) => q.id);
  state.ideasSeen = [...seen, ...state.options];
  state.lastIdeasDate = today();
  saveState(state);
  const kb = new InlineKeyboard();
  for (const q of options) kb.text(short(q.question, 60), `pick:${q.id}`).row();
  kb.text('🎲 3 others', 'more').text('✍️ My own question', 'own');
  const left = all.filter((q) => !state.ideasSeen.includes(q.id)).length;
  const head = wrapped ? '🔁 That was all of them — back to the top:' : "☀️ Today's reel — pick a question:";
  await say(`${head}\n\n${options.map((q, i) => `${i + 1}. ${q.question}\n   ${q.pillar} · score ${q.score}/50 · Nepal ${q.nepal}/10`).join('\n\n')}\n\n(${left} more in the bank)`, { reply_markup: kb });
}

async function askTake(qid, question) {
  setAwaiting({ type: 'take', qid, question });
  const kb = new InlineKeyboard().text('🤖 Suggest a take for me', `auto:${qid}`);
  await say(`👍 "${question}"\n\nSend your one-line take — your point of view the reel is built around.\nExample: "Free Wi-Fi isn't free; you pay with your data."`, { reply_markup: kb });
}

async function addOwnQuestion(question, note = 'Added from Telegram') {
  const bank = loadBank();
  const max = Math.max(0, ...bank.questions.map((q) => Number(String(q.id).replace(/\D/g, '')) || 0));
  const id = `q${String(max + 1).padStart(3, '0')}`;
  bank.questions.push({ id, question, pillar: 'hidden-truths', score: 45, nepal: 8, status: 'new', note });
  saveBank(bank);
  return askTake(id, question);
}

// Fully automatic: pick one of the top 3 questions at random and write it.
// Pick today's topic and ASK first: nothing is written (no tokens spent) until Puran approves.
async function autoDaily({ exclude = [] } = {}) {
  const state = loadState();
  state.lastIdeasDate = today();
  // Topics already offered today aren't offered again.
  if (state.offered?.date !== today()) state.offered = { date: today(), ids: [] };
  const skip = new Set([...exclude, ...state.offered.ids]);
  const top = pickOptions({ count: 3 + skip.size, recentPillars: recentPillars(), careerUsedThisWeek: careerUsedThisWeek(), pillarBoost: viewBoost() })
    .filter((q) => !skip.has(q.id))
    .slice(0, 3);
  if (!top.length) {
    saveState(state);
    return say('No more fresh topics to offer today. Send your own with ✍️, or add questions to brand/curiosity-bank.json.', { reply_markup: new InlineKeyboard().text('✍️ My own question', 'own') });
  }
  const q = top[Math.floor(Math.random() * top.length)];
  state.offered.ids.push(q.id);
  saveState(state);
  const timely = q.timely_until && Date.parse(q.timely_until) > Date.now() ? ' · 🗞️ in the news' : '';
  const kb = new InlineKeyboard()
    .text('✅ Write this', `tok:${q.id}`).text('🔀 Different topic', `tnx:${q.id}`).row()
    .text('📋 Show 3 options', 'more').text('✍️ My own question', 'own');
  await say(`☀️ Today's topic:\n${q.question}\n(${q.pillar} · Nepal ${q.nepal}/10${timely})\n\nNothing is written until you choose.`, { reply_markup: kb });
}

// If the daily run fails, try again in 15 minutes (up to 3 tries a day).
async function daily() {
  try {
    // Enough approved reels in stock: skip making a new one today (saves credits).
    if (readyCount() >= STOCK_MAX) {
      await say(`📦 ${readyCount()} approved reels are already in stock, so I'm skipping today's new one. Send /today if you want one anyway.`);
      return;
    }
    await (AUTO_PICK ? autoDaily() : sendIdeas());
  } catch (err) {
    const s = loadState();
    const tries = s.dailyTries?.date === today() ? s.dailyTries.count + 1 : 1;
    s.dailyTries = { date: today(), count: tries };
    if (tries < 3) {
      s.lastIdeasDate = null;
      s.retryAt = Date.now() + 15 * 60_000;
    }
    saveState(s);
    if (tries < 3) await say(`I'll try again in 15 minutes (attempt ${tries + 1} of 3).`).catch(() => {});
    throw err;
  }
}

// ---------- step 2-3: script + review ----------

async function startScript({ qid, question, take, pillar }) {
  const id = reelId(question);
  const job = saveJob({ id, qid, question, take: take || null, pillar, status: 'scripting', createdAt: new Date().toISOString(), swaps: {} });
  if (qid) setStatus(qid, 'drafted', { reel_id: id });
  await say(`✍️ Writing the script${RESEARCH ? ' (with fact research)' : ''}, then a second review. About 1–3 minutes…`);
  const dir = jobDir(id);
  const track = (step, model, u) => record(dir, step, model, u);
  const base = {
    id, question, pillar,
    take: take || 'No take given: propose the sharpest honest one-line takeaway yourself and put it in "take".',
  };
  let script;
  try {
    if (RESEARCH) {
      try {
        const r = await researchFacts({ question, take, pillar });
        track('research', r.model, r.usage);
        base.facts = r.facts;
        writeFileSync(join(dir, 'research.md'), r.facts);
      } catch (err) {
        console.warn(`[research] ${err.message} — writing without a fact sheet`);
      }
    }
    const w = await writeScript(base);
    track('script', w.model, w.usage);
    script = w.script;
  } catch (err) {
    if (err.raw) writeFileSync(join(dir, 'claude-raw.txt'), err.raw);
    if (err.usage) track('script (failed)', process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', err.usage);
    job.status = 'failed';
    saveJob(job);
    if (qid) setStatus(qid, 'new', { note: `Script failed on ${today()}` });
    throw err;
  }
  const r = await reviewLoop({ script, ...base, onUsage: track });
  await saveScript(job, r.script, r.reviews, r.unresolved, r.final);
}

async function saveScript(job, script, reviews, unresolved, final, banner) {
  const dir = jobDir(job.id);
  script = sanitizeScript(script);
  const result = validateScript(script);
  writeFileSync(join(dir, 'script.json'), JSON.stringify(script, null, 2));
  writeFileSync(join(dir, 'script.md'), renderMarkdown(script, result));
  if (reviews) writeFileSync(join(dir, 'review.json'), JSON.stringify(reviews, null, 2));
  Object.assign(job, { status: 'script_review', pillar: script.pillar, take: script.take, unresolved: Boolean(unresolved) });
  saveJob(job);
  await sendScriptPreview(job, script, reviews, result, final, banner);
}

async function sendScriptPreview(job, script, reviews, result, final, banner) {
  const last = final ?? reviews?.filter((r) => !r.discarded).at(-1);
  const polished = reviews?.some((r) => r.polish && !r.discarded) ? ' · polished with reviewer suggestions' : '';
  const scores = last?.scores ? Object.entries(last.scores).map(([k, v]) => `${k.replace('_', ' ')} ${v}`).join(' · ') : '';
  const reviewLine = reviews?.length
    ? `Review (${reviews.length} round${reviews.length === 1 ? '' : 's'}, ${last?.pass ? 'passed' : 'needs your eye'}${polished}): ${scores}`
    : 'Review: not re-run after your edit';
  const issues = last && !last.pass ? `\n⚠️ Unresolved:\n${(last.blocking_issues ?? []).map((i) => `• Scene ${i.scene}: ${i.issue}`).join('\n')}` : '';
  const scenes = (script.scenes ?? []).map((s) => `${s.no ?? '?'}. [${s.on_screen_text ?? '—'}]\n${s.narration}`).join('\n\n');
  const facts = (script.fact_check ?? []).map((f) => `• ${f.claim} (${f.confidence})`).join('\n');
  const head = [
    ...(banner ? [banner, ''] : []),
    `📝 Script — ${script.question}`,
    `Take: ${script.take}`,
    `${reviewLine}${issues}`,
    usingSubscription() ? 'Claude: on your subscription (no API cost)' : `Claude cost so far: ${usd(reelCost(jobDir(job.id)))}`,
  ].join('\n');
  // Telegram messages are capped at 4096 characters, so the script goes in its own
  // message(s) and the buttons always arrive last, in a short message of their own.
  await sayLong(`${head}\n\n${scenes}`);
  if (facts) await sayLong(`Facts used:\n${facts}`);
  const kb = new InlineKeyboard();
  if (result.ok) kb.text('✅ Approve', `sok:${job.id}`);
  else kb.text('🛠 Fix automatically', `sfx:${job.id}`);
  kb.text('✏️ Rewrite', `srw:${job.id}`).row().text('🔀 Different topic', `snx:${job.id}`).text('❌ Reject', `srj:${job.id}`);
  const status = result.ok
    ? `✅ Ready: ${result.chars} characters (~${Math.round(result.chars / 15)} s). Approve to make the video.`
    : `⚠️ Not ready yet: ${result.errors.slice(0, 3).join('; ')}`;
  await say(`${status}\n"${short(script.question, 70)}"`, { reply_markup: kb });
}

// Send text of any length, split on paragraph breaks under Telegram's limit.
async function sayLong(text, limit = 3800) {
  const parts = [];
  let cur = '';
  for (const para of String(text).split('\n\n')) {
    const next = cur ? `${cur}\n\n${para}` : para;
    if (next.length > limit && cur) { parts.push(cur); cur = para; } else cur = next;
  }
  if (cur) parts.push(cur);
  for (const p of parts) for (let i = 0; i < p.length; i += limit) await say(p.slice(i, i + limit));
}

// Which scenes a rewrite actually changed (so Puran can see his note landed).
function changedScenes(prev, next) {
  const out = [];
  for (const sc of next.scenes ?? []) {
    const old = (prev.scenes ?? []).find((x) => x.no === sc.no);
    if (!old || old.narration !== sc.narration || old.on_screen_text !== sc.on_screen_text) out.push(sc.no);
  }
  const other = ['cover', 'captions', 'youtube', 'take'].filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]));
  return { scenes: out, other };
}

async function rewriteScript(job, note) {
  await say(`✏️ Rewriting "${short(job.question, 60)}" with your note…`);
  const dir = jobDir(job.id);
  const previous = sanitizeScript(JSON.parse(readFileSync(join(dir, 'script.json'), 'utf8')));
  const factsFile = join(dir, 'research.md');
  const facts = existsSync(factsFile) ? readFileSync(factsFile, 'utf8') : undefined;
  const ask = (feedback) => writeScript({ id: job.id, question: job.question, take: job.take, pillar: job.pillar, facts, previous, feedback });

  const request = [
    `Puran's change request: "${note}"`,
    'Apply it exactly. If he quotes words, find that text in the script and change it there. If he names a scene number, change that scene. Keep every other scene word-for-word.',
  ];
  let w = await ask(request);
  record(dir, 'rewrite', w.model, w.usage);
  let diff = w.result?.ok ? changedScenes(previous, w.script) : null;

  // Nothing changed: ask once more, more pointedly, with the scene texts listed.
  if (w.result?.ok && !diff.scenes.length && !diff.other.length) {
    const list = previous.scenes.map((sc) => `Scene ${sc.no}: ${sc.narration}`).join('\n');
    w = await ask([...request, `Your last answer changed nothing. Here are the scenes:\n${list}\nDecide which scene(s) the request is about and rewrite those.`]);
    record(dir, 'rewrite', w.model, w.usage);
    diff = w.result?.ok ? changedScenes(previous, w.script) : null;
  }

  if (!w.result?.ok) {
    await say(`⚠️ I couldn't apply that note cleanly (${(w.result?.errors ?? []).slice(0, 2).join('; ')}). The script is unchanged; try the note again, e.g. "scene 3: ...".`);
    return saveScript(job, previous, null, false);
  }
  if (!diff.scenes.length && !diff.other.length) {
    await say('⚠️ I couldn\'t tell where to apply that note, so nothing changed. Tell me the scene number, e.g. "scene 2: make it shorter".');
    return saveScript(job, previous, null, false);
  }
  const what = [diff.scenes.length ? `scene${diff.scenes.length > 1 ? 's' : ''} ${diff.scenes.join(', ')}` : '', ...diff.other].filter(Boolean).join(' + ');
  await saveScript(job, w.script, null, false, null, `✏️ Changed: ${what}`);
}

// ---------- step 4: produce ----------

async function produce(job, flags = []) {
  job.status = 'producing';
  saveJob(job);
  await say(`🎙️ Making the video for "${short(job.question, 80)}" (voice → clips → render). This takes a few minutes.`);
  const r = await run([process.env.MAKE_REEL_SCRIPT || join(ROOT, 'src', 'make-reel.js'), jobDir(job.id), ...flags]);
  if (r.code !== 0) throw new Error(r.out.split('\n').filter(Boolean).slice(-12).join('\n'));
  await sendFinal(loadJob(job.id));
}

async function sendFinal(job) {
  const dir = jobDir(job.id);
  const script = JSON.parse(readFileSync(join(dir, 'script.json'), 'utf8'));
  job.status = 'final_review';
  saveJob(job);
  // Every message names its reel, so two reels in progress can't be mixed up.
  const title = short(script.question, 80);
  await say(`🎬 Video ready — "${title}"`);
  await withRetry(() => bot.api.sendPhoto(CHAT, new InputFile(join(dir, 'cover.png')), { caption: `Cover — ${title}` }));
  const video = telegramVideo(join(dir, 'reel.mp4'));
  if (video) {
    await withRetry(() => bot.api.sendVideo(CHAT, new InputFile(video), { supports_streaming: true, caption: title }));
  } else {
    await say(`The reel is too large to send here. Open it on your Mac: ${join(dir, 'reel.mp4')}`);
  }
  const broll = existsSync(join(dir, 'broll.json')) ? JSON.parse(readFileSync(join(dir, 'broll.json'), 'utf8')) : {};
  const clips = script.scenes.map((s) => { const b = broll[s.no]; return `${s.no}. ${!b ? 'no clip (text)' : b.type === 'graphic' ? `graphic ${b.emoji}` : `${b.query}${b.score != null ? ` (fit ${b.score}/10)` : ''}`}`; }).join('\n');
  await sendCaptions(script);
  const kb = new InlineKeyboard()
    .text('✅ Approve', `fok:${job.id}`).row()
    .text('🔁 Swap a clip', `fsw:${job.id}`).text('🎙️ Re-voice', `frv:${job.id}`).row()
    .text('🔎 Find new clips', `fnc:${job.id}`).text('🔄 Re-render (same voice)', `frr:${job.id}`).row()
    .text('🖼 Change cover', `fcv:${job.id}`).text('❌ Reject', `frj:${job.id}`).row()
    .text('📤 Already posted it myself', `fpd:${job.id}`);
  await say(`🎬 Final check — "${title}"\n\nClips by scene:\n${clips}${usingSubscription() ? '' : `\n\nClaude cost for this reel: ${usd(reelCost(dir))}`}`, { reply_markup: kb });
}

async function swapClip(job, scene) {
  job.swaps = job.swaps ?? {};
  job.swaps[scene] = (job.swaps[scene] ?? 0) + 1;
  saveJob(job);
  await say(`🔁 Swapping scene ${scene}'s clip (choice #${job.swaps[scene] + 1}) and re-rendering…`);
  const f = await run([join(ROOT, 'src', 'fetch-broll.js'), jobDir(job.id), '--scene', String(scene), '--skip', String(job.swaps[scene])]);
  if (f.code !== 0) throw new Error(f.out.split('\n').slice(-8).join('\n'));
  const r = await run([join(ROOT, 'render', 'scripts', 'render.mjs'), jobDir(job.id)]);
  if (r.code !== 0) throw new Error(r.out.split('\n').filter(Boolean).slice(-8).join('\n'));
  await sendFinal(loadJob(job.id));
}

const sendCaptions = (script) => sendCaptionsTo(bot.api, CHAT, script);

// ---------- cover changes from the phone (text, photo, style) ----------

const COVER_STYLES = ['classic', 'bold', 'photo', 'scene'];

function coverKeyboard(id) {
  return new InlineKeyboard()
    .text('✏️ New text', `fct:${id}`).text('🔀 Different photo', `fcp:${id}`).row()
    .text('🎨 Different style', `fcl:${id}`).text('✅ Approve', `fok:${id}`);
}

// Cover text from Puran: lines split on "/" or new lines; otherwise wrapped to ≤22 characters.
export function coverLines(text) {
  let lines = text.split(/\s*(?:\/|\n)\s*/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    lines = [];
    for (const w of text.trim().split(/\s+/)) {
      const last = lines[lines.length - 1];
      if (last && (last + ' ' + w).length <= 22) lines[lines.length - 1] = last + ' ' + w; else lines.push(w);
    }
  }
  while (lines.length > 4) { const [a, b] = lines.splice(-2); lines.push(`${a} ${b}`); }
  if (lines.length < 2) lines.push('');
  return lines.map((l) => l.slice(0, 22)).filter((l, i) => l || i < 2);
}

async function rerenderCover(job, note) {
  await say(`🖼 ${note} — making the cover…`);
  const r = await run([join(ROOT, 'render', 'scripts', 'render.mjs'), jobDir(job.id), '--cover-only']);
  if (r.code !== 0) throw new Error(r.out.split('\n').filter(Boolean).slice(-8).join('\n'));
  const script = JSON.parse(readFileSync(join(jobDir(job.id), 'script.json'), 'utf8'));
  await withRetry(() => bot.api.sendPhoto(CHAT, new InputFile(join(jobDir(job.id), 'cover.png')), { caption: `New cover — ${short(script.question, 80)}`, reply_markup: coverKeyboard(job.id) }));
}

async function setCoverText(job, text) {
  const p = join(jobDir(job.id), 'script.json');
  const script = JSON.parse(readFileSync(p, 'utf8'));
  const lines = coverLines(text);
  const all = lines.join(' ');
  const latin = all.match(/[A-Za-z][A-Za-z0-9-]+/g) ?? [];
  const hl = script.cover.highlight_word && all.includes(script.cover.highlight_word) ? script.cover.highlight_word : latin.sort((a, b) => b.length - a.length)[0] ?? lines[0].split(' ')[0];
  const cover = { ...script.cover, headline_lines: lines, highlight_word: hl };
  if (!cover.accent_word || !all.includes(cover.accent_word)) delete cover.accent_word;
  script.cover = cover;
  writeFileSync(p, JSON.stringify(sanitizeScript(script), null, 2));
  await rerenderCover(job, 'New text');
}



// ---------- scheduling on the platforms' own websites ----------
// After the final Approve, a separate signed-in Chrome on the Mac schedules the reel for the
// next free POST_AT slot on YouTube, TikTok, Facebook and Instagram (one reel per day). Anything
// that fails gets the posting pack for just that platform.

const WEB_PLATFORMS = ['youtube', 'tiktok', 'facebook', 'instagram'];
const PNAME = { youtube: 'YouTube', tiktok: 'TikTok', facebook: 'Facebook', instagram: 'Instagram' };
// The browser scheduler (src/schedule-web.js, src/web/) is optional: the public copy of this repo
// ships without it, and then approved reels go out as posting packs instead.
const PROFILE_DIR = () => process.env.WEB_PROFILE_DIR || join(ROOT, 'secrets', 'chrome-profile');
const SCHEDULER = () => process.env.SCHEDULE_WEB_SCRIPT || join(ROOT, 'src', 'schedule-web.js');
const hasScheduler = () => existsSync(SCHEDULER());
const NO_SCHEDULER = 'Automatic scheduling isn\'t included in this copy. Approved reels come as a posting pack (/pack) to post yourself.';
const webReady = () => process.env.WEB_SCHEDULE !== 'off' && hasScheduler() && existsSync(PROFILE_DIR());
const MAX_AHEAD_DAYS = 9; // TikTok allows up to 10 days ahead

// Next POST_HHMM at least 30 minutes away whose day has no other scheduled reel.
function nextFreeSlot(exceptId) {
  const taken = new Set(listJobs().filter((j) => j.id !== exceptId && j.web?.at && j.status !== 'rejected').map((j) => new Date(j.web.at).toLocaleDateString('en-CA')));
  const [h, mi] = POST_HHMM.split(':').map(Number);
  const d = new Date();
  d.setHours(h, mi, 0, 0);
  if (d.getTime() - Date.now() < 30 * 60_000) {
    // Today's slot has passed or is too close: post today a little later if today is still free
    // (the next quarter hour at least 40 minutes away, until 9:30 PM), otherwise tomorrow.
    const late = new Date(Math.ceil((Date.now() + 40 * 60_000) / (15 * 60_000)) * 15 * 60_000);
    const cutoff = new Date(); cutoff.setHours(21, 30, 0, 0);
    if (late <= cutoff && !taken.has(late.toLocaleDateString('en-CA'))) return late;
    d.setDate(d.getDate() + 1);
  }
  for (let i = 0; i <= MAX_AHEAD_DAYS; i++) {
    if (!taken.has(d.toLocaleDateString('en-CA'))) return d;
    d.setDate(d.getDate() + 1);
  }
  return null;
}
const dayText = (d) => {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const n = Math.round((new Date(d).setHours(0, 0, 0, 0) - t) / 86_400_000);
  const time = new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${n === 0 ? 'today' : n === 1 ? 'tomorrow' : new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })} at ${time}`;
};

function runSchedule(dir, at, platforms, dryRun, extra = []) {
  return new Promise((resolve) => {
    const args = [SCHEDULER(), dir, '--at', at.toISOString(), '--platforms', platforms.join(',')];
    if (dryRun) args.push('--dry-run');
    args.push(...extra);
    const p = track(spawn(process.execPath, args, { cwd: ROOT, env: process.env }));
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; process.stderr.write(d); });
    p.on('close', (code) => {
      const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop();
      try { resolve(JSON.parse(line)); } catch {
        resolve({ results: Object.fromEntries(platforms.map((k) => [k, { ok: false, error: `scheduler gave no result (exit ${code})${err.trim() ? `: ${short(err.trim().split('\n').pop(), 200)}` : ' — nothing ran'}` }])) });
      }
    });
  });
}

async function sendShots(results, caption) {
  // Successes show the scheduled post; failures show what was on screen when it stopped.
  const media = Object.entries(results).filter(([, r]) => r.shot && existsSync(r.shot))
    .map(([k, r], i) => ({ type: 'photo', media: new InputFile(r.shot), caption: `${r.ok ? '✅' : '❌'} ${PNAME[k]}${i === 0 ? ` — ${caption}` : ''}` }));
  if (media.length > 1) await withRetry(() => bot.api.sendMediaGroup(CHAT, media)).catch(() => {});
  else if (media.length === 1) await withRetry(() => bot.api.sendPhoto(CHAT, media[0].media, { caption })).catch(() => {});
}

async function scheduleJob(job, { platforms = null } = {}) {
  job = loadJob(job.id);
  const title = short(JSON.parse(readFileSync(join(jobDir(job.id), 'script.json'), 'utf8')).question, 80);
  // Keep the earlier time only if some platform is already booked for it; otherwise pick a fresh slot
  // (so a failed or stopped run can still go out today).
  const anyOk = WEB_PLATFORMS.some((k) => job.web?.results?.[k]?.ok);
  const at = job.web?.at && anyOk && new Date(job.web.at) > new Date(Date.now() + 16 * 60_000) ? new Date(job.web.at) : nextFreeSlot(job.id);
  if (!at || at.getTime() < Date.now() + 16 * 60_000) {
    if (!at) return say(`📦 "${title}" is approved and waiting: the next ${MAX_AHEAD_DAYS} days already have a reel. I'll schedule it when a day frees up.`);
  }
  const todo = platforms ?? WEB_PLATFORMS.filter((k) => !job.web?.results?.[k]?.ok);
  if (!todo.length) return say(`📅 "${title}" is already scheduled on all four for ${dayText(at)}.`);
  await say(`📅 Scheduling "${title}" for ${dayText(at)} on ${todo.map((k) => PNAME[k]).join(', ')}… (Chrome on the Mac, a few minutes)`);
  const r = await runSchedule(jobDir(job.id), at, todo, false);
  const fresh = loadJob(job.id);
  fresh.web = { at: at.toISOString(), results: { ...(fresh.web?.results ?? {}), ...r.results }, updatedAt: new Date().toISOString() };
  const failed = WEB_PLATFORMS.filter((k) => !fresh.web.results[k]?.ok);
  fresh.status = failed.length ? 'ready_to_post' : 'scheduled';
  saveJob(fresh);
  const lines = WEB_PLATFORMS.map((k) => {
    const x = fresh.web.results[k];
    return x?.ok ? `✅ ${PNAME[k]}${/cover not set/.test(x.detail ?? '') ? ' (cover not set)' : ''}${x.link ? ` — ${x.link}` : ''}` : `❌ ${PNAME[k]} — ${short(x?.error ?? 'not tried', 160)}`;
  });
  await sendShots(r.results, `Scheduled — ${title}`);
  const kb = failed.length ? new InlineKeyboard().text(`🔁 Try ${failed.map((k) => PNAME[k]).join(' + ')} again`, `wrt:${fresh.id}`) : undefined;
  await say(`📅 "${title}" — ${dayText(at)}\n${lines.join('\n')}${failed.length ? '\n\nI\'m sending the posting pack for the ones that need you.' : '\n\nAll four are scheduled. Nothing to do.'}`, kb ? { reply_markup: kb } : {});
  if (failed.length) {
    await sendPack(bot.api, CHAT, jobDir(fresh.id), { postAt: POST_AT, manual: failed, when: dayText(at) });
    if (failed.some((k) => /login|check/.test(fresh.web.results[k]?.kind ?? ''))) await say('🔑 Some sites need you to sign in again: send /weblogin (needs someone at the Mac).');
  }
}

// Reels approved earlier but not scheduled yet (a full week, or a failed run) get a slot.
async function scheduleStock() {
  if (!webReady()) return;
  for (const j of listJobs().filter((x) => x.status === 'ready_to_post' && !x.web?.at).sort((a, b) => (a.approvedAt ?? '').localeCompare(b.approvedAt ?? ''))) {
    if (!nextFreeSlot(j.id)) break;
    await scheduleJob(j);
  }
}

// ---------- step 5: approve, then the posting pack at REMINDER_TIME ----------

async function approveFinal(job) {
  job.status = 'ready_to_post';
  job.approvedAt = new Date().toISOString();
  saveJob(job);
  if (job.qid) setStatus(job.qid, 'used', { used_on: today(), reel_id: job.id });
  if (webReady()) return scheduleJob(job);
  if (nowHHMM() >= REMINDER_TIME) {
    await say(`✅ Approved. Today's ${REMINDER_TIME} reminder has passed, so here's the posting pack now.`);
    await sendPostingPack(job);
  } else {
    await say(`✅ Approved. At ${REMINDER_TIME} I'll send the posting pack (video, cover, captions) so you can schedule it for ${POST_AT}.`);
  }
}

async function sendPostingPack(job) {
  // Instagram posts itself (if connected); the pack covers the platforms still done by hand.
  let auto = null;
  if (!webReady() && instagramReady() && job.instagram?.status !== 'posted') {
    const at = job.instagram?.status === 'scheduled' && job.instagram.at ? new Date(job.instagram.at) : nextPostTime();
    job.instagram = { ...(job.instagram ?? {}), status: 'scheduled', at: at.toISOString(), attempts: 0 };
    auto = at;
  }
  const manual = job.web?.results ? WEB_PLATFORMS.filter((k) => !job.web.results[k]?.ok) : null;
  await sendPack(bot.api, CHAT, jobDir(job.id), { postAt: POST_AT, autoInstagram: auto ? whenText(auto) : null, instagramDone: job.instagram?.status === 'posted', manual, when: job.web?.at ? dayText(job.web.at) : null });
  job.packSentAt = new Date().toISOString();
  saveJob(job);
  const n = manual ? (manual.length === 1 ? PNAME[manual[0]] : `these ${manual.length}`) : auto || job.instagram?.status === 'posted' ? 'the other 3' : 'all 4';
  await say(`This pack is for posting by hand. After you've scheduled it yourself on ${n}, tap:`, { reply_markup: new InlineKeyboard().text(`✅ I scheduled it myself on ${n}`, `posted:${job.id}`) });
}

// ---------- Instagram auto-post ----------

let igBusy = false;
async function postInstagram(job) {
  if (igBusy) return;
  igBusy = true;
  const title = short(JSON.parse(readFileSync(join(jobDir(job.id), 'script.json'), 'utf8')).question, 80);
  job.instagram.status = 'posting';
  job.instagram.attempts = (job.instagram.attempts ?? 0) + 1;
  saveJob(job);
  try {
    const script = JSON.parse(readFileSync(join(jobDir(job.id), 'script.json'), 'utf8'));
    const r = await publishReel(jobDir(job.id), captionText(script, 'instagram'), { log: (l) => console.log(`[instagram] ${l}`) });
    const fresh = loadJob(job.id);
    fresh.instagram = { ...fresh.instagram, status: 'posted', postedAt: new Date().toISOString(), mediaId: r.id, permalink: r.permalink };
    saveJob(fresh);
    await say(`✅ Live on Instagram — "${title}"${r.permalink ? `\n${r.permalink}` : ''}`);
  } catch (e) {
    const fresh = loadJob(job.id);
    const tries = fresh.instagram.attempts ?? 1;
    if (tries < 3) {
      fresh.instagram = { ...fresh.instagram, status: 'scheduled', at: new Date(Date.now() + 10 * 60_000).toISOString(), lastError: e.message };
      saveJob(fresh);
      if (tries === 1) await say(`⏳ Instagram post for "${title}" didn't go through (${short(e.message, 200)}). Trying again in 10 minutes.`).catch(() => {});
    } else {
      fresh.instagram = { ...fresh.instagram, status: 'failed', lastError: e.message };
      saveJob(fresh);
      await say(`⚠️ Instagram post failed 3 times — "${title}"\n${short(e.message, 300)}\n\nPlease post it by hand from the posting pack (/pack). Send /instagram to check the connection.`).catch(() => {});
    }
  } finally {
    igBusy = false;
  }
}

function dueInstagram() {
  if (!instagramReady()) return null;
  return listJobs().find((j) => j.instagram?.status === 'scheduled' && Date.parse(j.instagram.at) <= Date.now()) ?? null;
}

async function sendDueReminders() {
  if (webReady()) return scheduleStock();
  // 'approved' = reels approved before the posting-pack flow existed.
  const due = listJobs().filter((j) => ['ready_to_post', 'approved'].includes(j.status)).sort((a, b) => (a.approvedAt ?? '').localeCompare(b.approvedAt ?? ''));
  if (!due.length) return;
  // One reel per day: the oldest approved one. The rest wait as backups.
  await sendPostingPack(due[0]);
  if (due.length > 1) await say(`📦 ${due.length - 1} more approved reel${due.length > 2 ? 's' : ''} in stock for the next days.`);
}

const readyCount = () => listJobs().filter((j) => ['ready_to_post', 'approved'].includes(j.status)).length;
const STOCK_MAX = Number(process.env.STOCK_MAX || 3);

async function reject(job, where) {
  job.status = 'rejected';
  saveJob(job);
  if (job.qid) setStatus(job.qid, 'new', { note: `Rejected at ${where} on ${today()}` });
  await say('❌ Rejected. The question went back into the Curiosity Bank, so it can come up again later. (Already posted it yourself? Use 📤 Already posted instead.) Send /today for a new one.');
}

// ---------- bot wiring ----------

// Only talk to Puran's chat. Before TELEGRAM_CHAT_ID is set, /start tells you the ID.
bot.use(async (ctx, next) => {
  const id = String(ctx.chat?.id ?? '');
  if (!CHAT) {
    if (ctx.message?.text?.startsWith('/start')) {
      await ctx.reply(`Hi! Your chat ID is ${id}.\nAdd this line to .env and restart the bot:\nTELEGRAM_CHAT_ID=${id}`);
    }
    return;
  }
  if (id !== CHAT) return;
  await next();
});

bot.command('start', (ctx) => ctx.reply(`Ready. ${AUTO_PICK ? `Every day at ${DAILY_TIME} I'll suggest a topic; once you tap ✅ I write the script and send it for your approval.` : `I'll send question options every day at ${DAILY_TIME}.`}\n\n/today — suggest a topic now\n/ideas — pick from options yourself\n/script — continue anything waiting (scripts, videos)\n/find words — find a topic (or just type the words)\n/pack — get a finished reel to post\n/say — fix how the voice says a word\n/restart — restart the bot\n/cost — this month's Claude spend\n/stats — record views\n/status — recent reels\n/bank — Curiosity Bank counts\n/help — this list`));
bot.command('help', (ctx) => ctx.reply('/today — make a reel now (auto topic)\n/ideas — pick from options\n/script — continue anything waiting (scripts, videos)\n/find words — find a topic (or just type the words)\n/pack — get a finished reel to post\n/say — fix how the voice says a word\n/instagram — Instagram API posting\n/restart — restart after the current task (/restart now: straight away)\n/cost — Claude spend this month\n/stats — record views, so topics improve\n/status — recent reels\n/bank — Curiosity Bank counts'));
bot.command('ideas', () => enqueue('Ideas', () => sendIdeas()));
bot.command('today', () => enqueue('Topic', () => autoDaily()));
bot.command('bank', (ctx) => {
  const qs = loadBank().questions;
  const c = (s) => qs.filter((q) => q.status === s).length;
  return ctx.reply(`Curiosity Bank: ${c('new')} new · ${c('drafted')} drafted · ${c('used')} used`);
});
// ---------- views: learn which kinds of topics work ----------
const POSTED = ['posted', 'ready_to_post', 'approved', 'scheduled'];
const viewBoost = () => pillarBoostFromViews(listJobs().filter((j) => j.views));

bot.command('stats', async (ctx) => {
  const reels = listJobs().filter((j) => POSTED.includes(j.status)).sort((a, b) => (b.postedAt ?? b.approvedAt ?? '').localeCompare(a.postedAt ?? a.approvedAt ?? '')).slice(0, 10);
  if (!reels.length) return ctx.reply('No posted reels yet.');
  setAwaiting({ type: 'views', ids: reels.map((r) => r.id) });
  const list = reels.map((r, i) => `${i + 1}. ${short(r.question, 60)}${r.views ? ` — now ${r.views.toLocaleString()} views` : ''}`).join('\n');
  await ctx.reply(`📊 Send total views (all platforms together), one per reel, like:\n1 12000\n2 5400\n\n${list}`);
});

// /pack — resend the posting pack for any finished reel.
function finishedReels() {
  const out = join(ROOT, 'output');
  if (!existsSync(out)) return [];
  return readdirSync(out)
    .filter((d) => existsSync(join(out, d, 'reel.mp4')) && existsSync(join(out, d, 'script.json')))
    .map((d) => ({ d, t: statSync(join(out, d, 'reel.mp4')).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .slice(0, 8)
    .map((x) => x.d);
}
bot.command('pack', async (ctx) => {
  const list = finishedReels();
  if (!list.length) return ctx.reply('No finished reels yet.');
  const kb = new InlineKeyboard();
  for (const d of list) {
    const q = JSON.parse(readFileSync(join(ROOT, 'output', d, 'script.json'), 'utf8')).question;
    kb.text(short(q, 55), `pk:${d}`.slice(0, 64)).row();
  }
  await ctx.reply('Which reel do you want to post?', { reply_markup: kb });
});
bot.callbackQuery(/^pk:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const dir = join(ROOT, 'output', ctx.match[1]);
  enqueue('Posting pack', async () => {
    await sendPack(bot.api, CHAT, dir, { postAt: POST_AT });
    if (loadJob(ctx.match[1])) await say('This pack is for posting by hand. After you\'ve scheduled it yourself everywhere, tap:', { reply_markup: new InlineKeyboard().text('✅ I scheduled it myself on all 4', `posted:${ctx.match[1]}`) });
  });
});

// /script — show the waiting script again with fresh buttons (free, no AI call).
// ---------- resume anything from the phone ----------
const ACTIVE = ['script_review', 'final_review', 'ready_to_post', 'approved', 'scheduled'];
const activeJobs = () => listJobs().filter((j) => ACTIVE.includes(j.status)).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
const STATUS_LABEL = { script_review: '📝 script waiting', final_review: '🎬 video waiting', ready_to_post: '📤 ready to post', approved: '📤 ready to post', scheduled: '📅 scheduled' };

// Show a reel where it left off: the script with its buttons, or the video with its buttons.
// A finished reel that isn't scheduled yet: automatic scheduling first, the manual pack second.
async function offerSchedule(job) {
  const slot = job.web?.at ? new Date(job.web.at) : nextFreeSlot(job.id);
  const kb = new InlineKeyboard();
  if (slot) kb.text(`📅 Schedule automatically (${dayText(slot)})`, `wsc:${job.id}`).row();
  kb.text('📦 Send the posting pack instead', `wpk:${job.id}`).row().text('📤 Already posted it myself', `fpd:${job.id}`);
  await say(`📤 "${short(job.question, 70)}" is approved but not scheduled yet.${slot ? '' : `\nThe next ${MAX_AHEAD_DAYS} days already have a reel.`}`, { reply_markup: kb });
}

async function resume(job) {
  const dir = jobDir(job.id);
  if (job.status === 'script_review') {
    const script = sanitizeScript(JSON.parse(readFileSync(join(dir, 'script.json'), 'utf8')));
    script.id = job.id;
    writeFileSync(join(dir, 'script.json'), JSON.stringify(script, null, 2));
    const reviews = existsSync(join(dir, 'review.json')) ? JSON.parse(readFileSync(join(dir, 'review.json'), 'utf8')) : null;
    return sendScriptPreview(job, script, reviews, validateScript(script));
  }
  if (job.status === 'final_review') return sendFinal(job);
  if (['ready_to_post', 'approved'].includes(job.status)) return webReady() ? offerSchedule(job) : sendPostingPack(job);
  if (job.status === 'scheduled' && job.web?.at) return say(`📅 "${short(job.question, 70)}" is scheduled for ${dayText(job.web.at)}.\n${WEB_PLATFORMS.map((k) => `${job.web.results?.[k]?.ok ? '✅' : '❌'} ${PNAME[k]}`).join('  ')}`);
  return say(`"${short(job.question, 70)}" is ${job.status}.`);
}

// /script — everything waiting for you, one tap to continue (free, no AI call).
bot.command('script', async (ctx) => {
  const jobs = activeJobs();
  if (!jobs.length) return ctx.reply('Nothing is waiting. Send /today for a new topic.');
  const kb = new InlineKeyboard();
  for (const j of jobs.slice(0, 8)) kb.text(`${STATUS_LABEL[j.status]} · ${short(j.question, 40)}`, `cont:${j.id}`.slice(0, 64)).row();
  await ctx.reply('What do you want to continue?', { reply_markup: kb });
});
bot.callbackQuery(/^cont:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const job = loadJob(ctx.match[1]);
  if (!job) return say('That reel is gone.');
  enqueue('Resume', () => resume(job));
});

// Find a topic by typing a few words: in-progress reels first, then the Curiosity Bank,
// and always an option to make a new reel on exactly what was typed.
const words = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length >= 3);
function matchScore(query, text) {
  const q = words(query);
  const t = words(text);
  return q.filter((w) => t.some((x) => x.startsWith(w.slice(0, Math.max(3, w.length - 2))) || w.startsWith(x.slice(0, Math.max(3, x.length - 2))))).length / Math.max(1, q.length);
}
async function findTopic(text) {
  const jobs = activeJobs().map((j) => ({ j, m: matchScore(text, j.question) })).filter((x) => x.m >= 0.5).sort((a, b) => b.m - a.m).slice(0, 3);
  const busy = new Set(activeJobs().map((j) => j.qid));
  const qs = loadBank().questions
    .filter((q) => ['new', 'drafted'].includes(q.status) && !busy.has(q.id))
    .map((q) => ({ q, m: matchScore(text, q.question) }))
    .filter((x) => x.m >= 0.5)
    .sort((a, b) => b.m - a.m || rankOf(b.q) - rankOf(a.q))
    .slice(0, 4);
  const kb = new InlineKeyboard();
  for (const { j } of jobs) kb.text(`▶️ Continue: ${short(j.question, 42)}`, `cont:${j.id}`.slice(0, 64)).row();
  for (const { q } of qs) kb.text(`✅ ${short(q.question, 48)}`, `tok:${q.id}`).row();
  setAwaiting({ type: 'newtopic', text });
  kb.text(`➕ New reel: "${short(text, 30)}"`, 'newq');
  const head = jobs.length || qs.length ? `Topics matching "${short(text, 40)}":` : `Nothing in the bank matches "${short(text, 40)}".`;
  await say(head, { reply_markup: kb });
}
const rankOf = (q) => (q.score ?? 0) + (q.nepal ?? 0);
bot.command('find', (ctx) => {
  const t = ctx.match?.trim();
  if (!t) return ctx.reply('Type a few words after /find, e.g. /find unlimited data pack — or just send the words.');
  return findTopic(t);
});
bot.callbackQuery('newq', async (ctx) => {
  await ctx.answerCallbackQuery();
  const { awaiting } = loadState();
  const t = awaiting?.type === 'newtopic' ? awaiting.text : null;
  setAwaiting(null);
  if (!t) return say('Send the topic again, please.');
  const question = /[?？]$/.test(t) ? t : `${t}?`;
  return addOwnQuestion(question);
});

// Browser scheduling from the phone.
bot.command('schedule', async () => {
  const up = listJobs().filter((j) => j.web?.at && Date.parse(j.web.at) > Date.now() - 3_600_000).sort((a, b) => a.web.at.localeCompare(b.web.at));
  if (!up.length) return say(webReady() ? 'Nothing scheduled yet. Approve a final video and I\'ll schedule it.' : 'Browser scheduling isn\'t set up yet: send /weblogin (needs someone at the Mac).');
  return say(up.map((j) => `📅 ${dayText(j.web.at)} — ${short(j.question, 50)}\n   ${WEB_PLATFORMS.map((k) => `${j.web.results?.[k]?.ok ? '✅' : '❌'} ${PNAME[k]}`).join('  ')}`).join('\n\n'));
});
bot.command('weblogin', async () => {
  if (!hasScheduler()) return say(NO_SCHEDULER);
  await say('🔑 Opening the scheduling Chrome on the Mac with YouTube Studio, TikTok Studio, Facebook and Instagram. Sign in on each tab, then close that Chrome window. (This one needs someone at the Mac.)');
  const r = await run([join(ROOT, 'scripts', 'web-login.mjs')]);
  await say(r.code === 0 ? '✅ Saved. Send /webtest to check all four without posting anything.' : `⚠️ The login window closed with an error:\n${short(r.out.trim().split('\n').slice(-3).join('\n'), 300)}`);
});
bot.command('webtest', (ctx) => enqueue('Web test', async () => {
  if (!hasScheduler()) return say(NO_SCHEDULER);
  const job = listJobs().filter((j) => existsSync(join(jobDir(j.id), 'reel.mp4'))).sort((a, b) => (b.approvedAt ?? b.id).localeCompare(a.approvedAt ?? a.id))[0];
  if (!job) return say('No finished reel to test with yet.');
  const at = nextFreeSlot(job.id) ?? nextPostTime();
  await say(`🧪 Test run with "${short(job.question, 60)}": filling in all four sites for ${dayText(at)} and stopping before the final Schedule button. Nothing gets posted.`);
  const r = await runSchedule(jobDir(job.id), at, WEB_PLATFORMS, true);
  await sendShots(r.results, 'Test run — filled in, not scheduled');
  await say(WEB_PLATFORMS.map((k) => (r.results[k]?.ok ? `✅ ${PNAME[k]} ready${/cover not set/.test(r.results[k].detail ?? '') ? ' (cover not set)' : ''}` : `❌ ${PNAME[k]} — ${short(r.results[k]?.error ?? '?', 200)}`)).join('\n'));
}));

// Instagram connection from the phone: /instagram <token> to connect, /instagram for status.
bot.command('instagram', async (ctx) => {
  const arg = (ctx.match ?? '').trim();
  if (arg) {
    // The token shouldn't stay in the chat history.
    ctx.deleteMessage().catch(() => {});
    try {
      const name = await setToken(arg);
      return say(`✅ Instagram connected as @${name}. Approved reels now post themselves at ${POST_AT}.${cloudflaredInstalled() ? '' : '\n\n⚠️ One more step on the Mac: brew install cloudflared'}`);
    } catch (e) {
      return say(`❌ That token didn't work: ${short(e.message, 200)}`);
    }
  }
  if (!instagramReady()) return say('Instagram is not connected yet. Create the token in the Meta app dashboard, then send:\n/instagram <token>');
  try {
    const a = await accountInfo();
    const next = listJobs().filter((j) => j.instagram?.status === 'scheduled').sort((x, y) => x.instagram.at.localeCompare(y.instagram.at))[0];
    const last = listJobs().filter((j) => j.instagram?.status === 'posted').sort((x, y) => (y.instagram.postedAt ?? '').localeCompare(x.instagram.postedAt ?? ''))[0];
    return say([
      `📸 Instagram: @${a.username}`,
      cloudflaredInstalled() ? '🔗 Cloudflare link: ready' : '⚠️ cloudflared is missing on the Mac: brew install cloudflared',
      next ? `⏰ Next post: ${new Date(next.instagram.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : '⏰ Nothing scheduled',
      last ? `✅ Last post: ${last.instagram.permalink ?? last.id}` : null,
      a.quota ? `Posts in the last 24 h: ${a.quota.quota_usage}/${a.quota.config?.quota_total ?? 100}` : null,
    ].filter(Boolean).join('\n'));
  } catch (e) {
    return say(`⚠️ Instagram connection problem: ${short(e.message, 300)}\nCreate a new token in the Meta app dashboard and send /instagram <token>.`);
  }
});

// Restart from the phone: waits for anything running to finish, then exits; launchd starts the
// bot again within ~30 seconds (KeepAlive in scripts/autostart.sh) with the latest code.
// "/fbnow": post the newest approved reel that isn't on Facebook yet to the Facebook profile right away.
bot.command('fbnow', async () => {
  if (!hasScheduler()) return say(NO_SCHEDULER);
  const job = listJobs().filter((j) => j.status !== 'rejected' && j.status !== 'posted' && existsSync(join(jobDir(j.id), 'reel.mp4')) && !j.web?.results?.facebook?.ok)
    .sort((a, b) => b.id.localeCompare(a.id))[0];
  if (!job) return say('Nothing waiting for Facebook.');
  const title = short(JSON.parse(readFileSync(join(jobDir(job.id), 'script.json'), 'utf8')).question, 80);
  await say(`📘 Posting "${title}" to Facebook now… (Chrome on the Mac, a few minutes)`);
  enqueue('Facebook now', async () => {
    const r = await runSchedule(jobDir(job.id), new Date(), ['facebook'], false, ['--now']);
    const x = r.results.facebook ?? { ok: false, error: 'no result' };
    const fresh = loadJob(job.id);
    fresh.web = { ...(fresh.web ?? {}), results: { ...(fresh.web?.results ?? {}), facebook: { ...x, postedNow: x.ok ? new Date().toISOString() : undefined } }, updatedAt: new Date().toISOString() };
    saveJob(fresh);
    await sendShots({ facebook: x }, `Facebook — ${title}`);
    await say(x.ok ? `✅ Facebook: posted now — "${title}"` : `❌ Facebook — ${short(x.error ?? '', 200)}`);
  });
});

bot.command('restart', async (ctx) => {
  // "/restart now": stop whatever is running (render, scheduling) and restart straight away.
  if (/\bnow\b/i.test(ctx.match ?? '')) {
    const n = children.size;
    for (const p of children) { try { p.kill('SIGTERM'); } catch {} }
    await say(`🔄 Restarting now${n ? ` (stopped ${n} running job${n > 1 ? 's' : ''}; nothing half-done is kept as booked)` : ''}. Back in about 30 seconds.`);
    const s = loadState();
    s.restartNotice = new Date().toISOString();
    saveState(s);
    setTimeout(() => process.exit(0), 1500);
    return;
  }
  await say('🔄 Restarting after anything that is running finishes. I\'ll message you when I\'m back (about 30 seconds). To stop the running job and restart at once: /restart now');
  enqueue('Restart', async () => {
    const s = loadState();
    s.restartNotice = new Date().toISOString();
    saveState(s);
    await bot.stop().catch(() => {});
    process.exit(0);
  });
});

// Pronunciation from the phone: /say Fair Usage Policy = फेयर युसेज पोलिसी
bot.command('say', async (ctx) => {
  const arg = (ctx.match ?? '').trim();
  if (!arg) {
    const terms = Object.entries(readDict().terms ?? {}).slice(-12).map(([k, v]) => `${k} → ${v}`).join('\n');
    return say(`How the voice says words:\n/say Fair Usage Policy = फेयर युसेज पोलिसी — set it\n/say -Fair Usage Policy — back to the English spelling\nThen tap 🎙️ Re-voice on the video.\n\nLatest:\n${terms}`);
  }
  if (arg.startsWith('-')) {
    const t = arg.slice(1).trim();
    return say(removeTerm(t) ? `Removed "${t}". The voice reads it as written now.` : `"${t}" isn't in the list.`);
  }
  const m = arg.match(/^(.+?)\s*(?:=|->|→)\s*(.+)$/);
  if (!m) return say('Write it as: /say English words = how to say them');
  addTerms({ [m[1].trim()]: m[2].trim() });
  await say(`Saved: "${m[1].trim()}" → ${m[2].trim()}\nEvery future reel says it this way. For a reel already made, tap 🎙️ Re-voice.`);
});

bot.command('cost', (ctx) => {
  const m = monthCost();
  const steps = Object.entries(m.steps).sort((a, b) => b[1] - a[1]).map(([k, v]) => `• ${k}: ${usd(v)}`).join('\n');
  const per = m.reels ? usd(m.usd / m.reels) : '—';
  return ctx.reply(`💰 Claude API, ${m.month}: ${usd(m.usd)} across ${m.reels} reel${m.reels === 1 ? '' : 's'} (≈${per} each, ${m.searches} web searches)\n${steps || 'No usage recorded yet.'}\n\nChatGPT review and ElevenLabs are billed separately.`);
});

bot.command('status', (ctx) => {
  const jobs = listJobs().slice(0, 7);
  return ctx.reply(jobs.length ? jobs.map((j) => `• ${j.status} — ${j.question}`).join('\n') : 'No reels yet. Send /ideas.');
});

bot.callbackQuery('more', async (ctx) => { await ctx.answerCallbackQuery(); enqueue('Ideas', () => sendIdeas({ more: true })); });
bot.callbackQuery('own', async (ctx) => {
  await ctx.answerCallbackQuery();
  setAwaiting({ type: 'question' });
  await say('Send your question (one line, as viewers would ask it).');
});
bot.callbackQuery('dupok', async (ctx) => {
  await ctx.answerCallbackQuery();
  const { awaiting } = loadState();
  if (awaiting?.type === 'dup') await addOwnQuestion(awaiting.question, 'Added from Telegram despite a similar published reel — use a clearly different angle');
});
bot.callbackQuery(/^tok:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const q = getQuestion(ctx.match[1]);
  const busy = activeJobs().find((j) => j.qid === q?.id);
  if (busy) return enqueue('Resume', () => resume(busy));
  if (!q || !['new', 'drafted'].includes(q.status)) return say('That topic is no longer available. Send /today for another.');
  await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  enqueue('Script', () => startScript({ qid: q.id, question: q.question, take: null, pillar: q.pillar }));
});
bot.callbackQuery(/^tnx:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  enqueue('Topic', () => autoDaily({ exclude: [ctx.match[1]] }));
});
bot.callbackQuery(/^pick:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const q = getQuestion(ctx.match[1]);
  if (q) await askTake(q.id, q.question);
});
bot.callbackQuery(/^auto:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const s = loadState();
  const q = getQuestion(ctx.match[1]) ?? { id: null, question: s.awaiting?.question };
  setAwaiting(null);
  enqueue('Script', () => startScript({ qid: q.id, question: q.question, take: null, pillar: q.pillar }));
});

const withJob = (fn) => async (ctx) => {
  await ctx.answerCallbackQuery();
  const job = loadJob(ctx.match[1]);
  if (!job) return say('That reel no longer exists.');
  return fn(job, ctx);
};
bot.callbackQuery(/^sok:(.+)$/, withJob((job) => enqueue('Production', () => produce(job))));
bot.callbackQuery(/^sfx:(.+)$/, withJob((job) => enqueue('Fix', async () => {
  const dir = jobDir(job.id);
  const current = JSON.parse(readFileSync(join(dir, 'script.json'), 'utf8'));
  const { errors } = validateScript(current);
  const factsFile = join(dir, 'research.md');
  const w = await writeScript({
    id: job.id, question: job.question, take: job.take, pillar: job.pillar,
    facts: existsSync(factsFile) ? readFileSync(factsFile, 'utf8') : undefined,
    previous: current, feedback: errors.map((e) => `Fix: ${e}`),
  });
  record(dir, 'fix', w.model, w.usage);
  await saveScript(job, w.script, null, false);
})));
bot.callbackQuery(/^srw:(.+)$/, withJob(async (job) => { setAwaiting({ type: 'note', id: job.id }); await say('What should change? Send a short note (e.g. "simpler hook", "mention eSewa").'); }));
bot.callbackQuery(/^srj:(.+)$/, withJob((job) => reject(job, 'script')));
bot.callbackQuery(/^snx:(.+)$/, withJob(async (job) => {
  job.status = 'rejected';
  saveJob(job);
  if (job.qid) setStatus(job.qid, 'new', { note: `Skipped on ${today()}` });
  enqueue('Script', () => autoDaily({ exclude: job.qid ? [job.qid] : [] }));
}));
bot.callbackQuery(/^fok:(.+)$/, withJob((job) => enqueue('Approve', () => approveFinal(job))));
bot.callbackQuery(/^posted:(.+)$/, withJob(async (job) => {
  job.status = 'posted';
  job.postedAt = new Date().toISOString();
  saveJob(job);
  await say('🎉 Noted: you scheduled it yourself. (Nothing was scheduled by the bot for this one.)');
}));
bot.callbackQuery(/^fsw:(.+)$/, withJob(async (job) => { setAwaiting({ type: 'swap', id: job.id }); await say('Which scene number should get a different clip?'); }));
bot.callbackQuery(/^frv:(.+)$/, withJob((job) => enqueue('Re-voice', () => produce(job, ['--revoice']))));
// New stock search + AI fit check for every scene (the voice is redone too if its words changed).
// Render the video again with the existing voice and clips (after a template or timing fix; no ElevenLabs credit).
bot.callbackQuery(/^frr:(.+)$/, withJob((job) => enqueue('Re-render', async () => {
  await say(`🔄 Re-rendering "${short(job.question, 70)}" with the same voice…`);
  const r = await run([join(ROOT, 'render', 'scripts', 'render.mjs'), jobDir(job.id)]);
  if (r.code !== 0) throw new Error(r.out.split('\n').filter(Boolean).slice(-8).join('\n'));
  await sendFinal(loadJob(job.id));
})));
bot.callbackQuery(/^fnc:(.+)$/, withJob((job) => enqueue('New clips', () => produce(job, ['--reclips']))));
bot.callbackQuery(/^fcv:(.+)$/, withJob(async (job) => say('What should change on the cover?', { reply_markup: coverKeyboard(job.id) })));
bot.callbackQuery(/^fct:(.+)$/, withJob(async (job) => { setAwaiting({ type: 'covertext', id: job.id }); await say('Send the cover text. Use / to choose where lines break, e.g.\nUnlimited Data Pack / साँच्चै Unlimited / हुन्छ?'); }));
bot.callbackQuery(/^fcp:(.+)$/, withJob((job) => enqueue('Cover', async () => {
  const t = JSON.parse(readFileSync(join(jobDir(job.id), 'timeline.json'), 'utf8'));
  job.coverAvoid = [...new Set([...(job.coverAvoid ?? []), t.coverPhoto])];
  delete job.coverPhoto;
  saveJob(job);
  await rerenderCover(job, 'Different photo');
})));
bot.callbackQuery(/^fcl:(.+)$/, withJob((job) => enqueue('Cover', async () => {
  const t = JSON.parse(readFileSync(join(jobDir(job.id), 'timeline.json'), 'utf8'));
  const cur = job.coverLayout ?? t.coverLayout ?? 'classic';
  job.coverLayout = COVER_STYLES[(COVER_STYLES.indexOf(cur) + 1) % COVER_STYLES.length];
  saveJob(job);
  await rerenderCover(job, `Style: ${job.coverLayout}`);
})));
bot.callbackQuery(/^frj:(.+)$/, withJob((job) => reject(job, 'final video')));
// A reel Puran posted by hand: done, and its topic is used (not back in the bank).
bot.callbackQuery(/^fpd:(.+)$/, withJob(async (job) => {
  job.status = 'posted';
  job.postedAt = new Date().toISOString();
  saveJob(job);
  if (job.qid) setStatus(job.qid, 'used', { used_on: today(), reel_id: job.id });
  await say(`📤 Marked as posted — "${short(job.question ?? job.id, 60)}". It won't be scheduled or suggested again.`);
}));
bot.callbackQuery(/^wrt:(.+)$/, withJob((job) => enqueue('Schedule', () => scheduleJob(job))));
bot.callbackQuery(/^wsc:(.+)$/, withJob((job) => enqueue('Schedule', () => scheduleJob(job))));
bot.callbackQuery(/^wpk:(.+)$/, withJob((job) => enqueue('Posting pack', () => sendPostingPack(job))));

bot.on('message:text', async (ctx) => {
  const text = ctx.message.text.trim();
  if (text.startsWith('/')) return;
  const { awaiting } = loadState();
  // Nothing asked for: treat the words as a topic search.
  if (!awaiting || awaiting.type === 'newtopic') return findTopic(text);
  setAwaiting(null);
  if (awaiting.type === 'question') {
    const question = text.endsWith('?') ? text : `${text}?`;
    const dupes = findSimilar(question);
    if (dupes.length) {
      setAwaiting({ type: 'dup', question });
      const kb = new InlineKeyboard().text('Make it anyway (new angle)', 'dupok').row().text('Show other options', 'more');
      return say(`⚠️ Looks like you've covered this already:\n${dupes.slice(0, 3).map((q) => `• ${q.question} — ${q.note ?? q.status}`).join('\n')}`, { reply_markup: kb });
    }
    return addOwnQuestion(question);
  }
  if (awaiting.type === 'take') {
    const q = awaiting.qid ? getQuestion(awaiting.qid) : null;
    return enqueue('Script', () => startScript({ qid: awaiting.qid, question: awaiting.question, take: text, pillar: q?.pillar }));
  }
  if (awaiting.type === 'views') {
    let n = 0;
    for (const m of text.matchAll(/(\d+)\s*[.):-]?\s+([\d,.]+)\s*(k)?/gi)) {
      const id = awaiting.ids[Number(m[1]) - 1];
      const job = id && loadJob(id);
      if (!job) continue;
      job.views = Math.round(Number(m[2].replace(/,/g, '')) * (m[3] ? 1000 : 1));
      job.viewsAt = new Date().toISOString();
      saveJob(job);
      n++;
    }
    const boost = viewBoost();
    const tips = Object.entries(boost).sort((a, b) => b[1] - a[1]).map(([p, v]) => `${p} ${v > 0 ? '+' : ''}${v}`).join(', ');
    return say(`✅ Saved views for ${n} reel${n === 1 ? '' : 's'}.${tips ? `\nTopic picking now leans: ${tips}` : '\nI need views for a few more reels before topic picking adjusts.'}`);
  }
  if (awaiting.type === 'covertext') {
    const job = loadJob(awaiting.id);
    return enqueue('Cover', () => setCoverText(job, text));
  }
  if (awaiting.type === 'note') {
    const job = loadJob(awaiting.id);
    return enqueue('Rewrite', () => rewriteScript(job, text));
  }
  if (awaiting.type === 'swap') {
    const job = loadJob(awaiting.id);
    const n = Number(text);
    if (!job || !Number.isInteger(n)) return ctx.reply('Send just the scene number, e.g. 4. Tap "Swap a clip" again.');
    return enqueue('Swap', () => swapClip(job, n));
  }
});

bot.catch((err) => console.error('bot error', err));

export { bot };

// Daily schedule: check every minute; runs once per day after DAILY_TIME
// (also catches up if the Mac was asleep at that time).
if (!process.env.BOT_TEST) setInterval(() => {
  if (!CHAT) return;
  const s = loadState();
  if (s.lastIdeasDate !== today() && nowHHMM() >= DAILY_TIME && Date.now() >= (s.retryAt ?? 0)) {
    s.lastIdeasDate = today();
    saveState(s);
    enqueue('Daily reel', daily);
  }
  // Sunday evening: ask for this week's view counts.
  if (new Date().getDay() === 0 && nowHHMM() >= '20:00' && s.lastStatsNudge !== today()) {
    s.lastStatsNudge = today();
    saveState(s);
    say('📊 Weekly check-in: send /stats and add this week\'s view counts, so topic picking learns what works.').catch(() => {});
  }
  if (s.lastReminderDate !== today() && nowHHMM() >= REMINDER_TIME) {
    s.lastReminderDate = today();
    saveState(s);
    enqueue('Posting reminder', sendDueReminders);
  }
  // Instagram: post what's due (runs beside the queue, so a long video build can't delay it).
  const ig = dueInstagram();
  if (ig) postInstagram(ig).catch((e) => console.error('[instagram]', e.message));
  if (s.lastIgRefresh !== today() && instagramReady()) {
    s.lastIgRefresh = today();
    saveState(s);
    refreshTokenIfDue().catch((e) => say(`⚠️ Couldn't refresh the Instagram token: ${short(e.message, 200)}. Send /instagram to check.`).catch(() => {}));
  }
}, 60_000);

// Questions left as 'drafted' by failed or abandoned runs go back to 'new'.
{
  // Nothing is running when the bot starts, so 'scripting'/'producing' jobs are leftovers.
  // An Instagram post cut off by a restart is tried again.
  for (const j of listJobs().filter((x) => x.instagram?.status === 'posting')) {
    j.instagram.status = 'scheduled';
    saveJob(j);
  }
  for (const j of listJobs().filter((x) => ['scripting', 'producing'].includes(x.status))) {
    j.status = j.status === 'producing' ? 'script_review' : 'failed';
    saveJob(j);
  }
  const active = new Set(['script_review', 'final_review', 'ready_to_post', 'approved']);
  const busy = new Set(listJobs().filter((j) => active.has(j.status)).map((j) => j.qid));
  const freed = loadBank().questions.filter((q) => q.status === 'drafted' && !busy.has(q.id));
  for (const q of freed) setStatus(q.id, 'new', { note: `Back to new on ${today()} (run did not finish)` });
  if (freed.length) console.log(`Returned ${freed.length} stuck question(s) to the bank.`);
}
if (!process.env.BOT_TEST) {
  const st = loadState();
  if (st.restartNotice) {
    delete st.restartNotice;
    saveState(st);
    say('✅ Restarted — running the latest version.').catch(() => {});
  }
  console.log(`Reels bot running. Daily ${AUTO_PICK ? 'auto reel' : 'ideas'} at ${DAILY_TIME}. ${CHAT ? `Chat ${CHAT}.` : 'Send /start to your bot to get your chat ID.'}`);
  bot.start();
}
