// The posting pack: cover, full-quality reel and ready-to-paste captions,
// sent to Telegram so Puran can schedule the reel himself.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { InputFile } from 'grammy';
import { postableVideo } from './preview.js';

// Retry through short network drops.
async function retry(fn, tries = 5) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (err) {
      if (i >= tries || !/Network request|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|429|5\d\d/i.test(String(err?.message ?? err))) throw err;
      await new Promise((r) => setTimeout(r, Math.min(30_000, 2000 * 2 ** (i - 1))));
    }
  }
}
const send = (api, chat, text) => retry(() => api.sendMessage(chat, text));

export const PLATFORMS = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok']];

// Caption + hashtags exactly once: any hashtags the writer put inside the caption
// are removed and merged with the hashtag list (no duplicates, original order).
export function captionText(script, key) {
  const raw = script.captions?.[key] ?? '';
  const inline = raw.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  const body = raw.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const seen = new Set();
  const tags = [...(script.hashtags?.[key] ?? []), ...inline].filter((t) => {
    const k = t.toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
  return tags.length ? `${body}\n\n${tags.join(' ')}` : body;
}

// YouTube Shorts: a title and a description (hashtags at the end, #Shorts included).
// Older scripts without a youtube block get one built from the cover and Facebook caption.
export function youtubeMeta(script) {
  const yt = script.youtube ?? {};
  const title = (yt.title ?? `${script.cover?.headline_lines?.join(' ') ?? script.question} | Nepali`).replace(/\s+/g, ' ').trim().slice(0, 100);
  const body = (yt.description ?? (script.captions?.facebook ?? '')).replace(/#[\p{L}\p{N}_]+/gu, '').replace(/\n{3,}/g, '\n\n').trim();
  const seen = new Set();
  const tags = [...(yt.hashtags ?? []), '#Shorts', '#NepaliTech', ...(script.hashtags?.facebook ?? [])]
    .filter((t) => { const k = t.toLowerCase(); return !seen.has(k) && seen.add(k); })
    .slice(0, 5);
  return { title, description: `${body}\n\n${tags.join(' ')}` };
}

export async function sendCaptions(api, chat, script, { skip = [] } = {}) {
  for (const [key, label] of PLATFORMS.filter(([k]) => !skip.includes(k))) {
    await send(api, chat, `📋 ${label} caption ↓`);
    await send(api, chat, captionText(script, key));
  }
  if (skip.includes('youtube')) return;
  const yt = youtubeMeta(script);
  await send(api, chat, '📋 YouTube Shorts title ↓');
  await send(api, chat, yt.title);
  await send(api, chat, '📋 YouTube Shorts description ↓');
  await send(api, chat, yt.description);
}

const NAMES = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube Shorts' };
const listNames = (keys) => { const n = keys.map((k) => NAMES[k]); return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0]; };

// `manual`: only these platforms are done by hand (the rest were scheduled automatically).
export async function sendPack(api, chat, dir, { postAt = '6:00 PM', intro = true, autoInstagram = null, instagramDone = false, manual = null, when = null } = {}) {
  const script = JSON.parse(readFileSync(join(dir, 'script.json'), 'utf8'));
  const igAuto = Boolean(autoInstagram) || instagramDone;
  const hand = manual ?? Object.keys(NAMES).filter((k) => !(k === 'instagram' && igAuto));
  if (intro) {
    const where = listNames(hand) + (when ? ` (${when})` : '');
    const ig = autoInstagram ? `\n📸 Instagram posts itself ${autoInstagram}.` : instagramDone ? '\n📸 Already live on Instagram.' : '';
    await send(api, chat, `⏰ Schedule this reel for ${postAt} on ${where}.${ig}\n\n"${script.question}"`);
  }
  if (existsSync(join(dir, 'cover.png'))) {
    await retry(() => api.sendPhoto(chat, new InputFile(join(dir, 'cover.png')), { caption: 'Cover — use as the reel thumbnail' }));
  }
  const reel = join(dir, 'reel.mp4');
  const file = existsSync(reel) ? postableVideo(reel) : null;
  if (file) {
    // As a file, so Telegram keeps full quality. Save it to your phone from here.
    await retry(() => api.sendDocument(chat, new InputFile(file, `${basename(dir)}.mp4`), { caption: 'Full-quality reel — save to your phone' }));
  } else {
    await send(api, chat, `The reel is missing or too large for Telegram. It's on your Mac: ${reel}`);
  }
  await sendCaptions(api, chat, script, { skip: Object.keys(NAMES).filter((k) => !hand.includes(k)) });
}
