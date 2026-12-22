// Builds the frame-accurate timeline the Remotion templates render from.
// Runs in Node (not in the browser), so it can use the same text cleaner as the voice stage.

import { loadDictionary, normalizeForTTS } from '../../src/normalize.js';

const FPS = 30;
const OUTRO_S = 2.5;
const CHARS_PER_S = 15; // used only when there is no voice alignment yet

// Which pose to show for each beat.
const BEAT_POSE = {
  question: 'thinking',
  reveal: 'pointing',
  mechanism: 'explaining',
  example: 'explaining',
  nuance: 'thinking',
  takeaway: 'pointing',
  action_question: 'thumbs-up',
};

// "fill" = crop to full screen. "fit" = whole clip sharp in a band, blurred copy behind.
// Crop-to-fill only when the clip needs at most 1.25x enlargement (4K or vertical sources).
const SHOT_FRAMES = 78; // ~2.6 s at 30 fps
const MAX_UPSCALE = 1.25;
function layoutFor(b) {
  if (!b.width || !b.height) return 'fill';
  const scale = Math.max(1080 / b.width, 1920 / b.height);
  return scale > MAX_UPSCALE ? 'fit' : 'fill';
}

// Height of the sharp band for clips that can't fill the screen: crop the sides
// as far as the upscale limit allows, so a 1080p landscape clip becomes a tall
// 4:5 band (1350 px) instead of a thin 16:9 strip (608 px).
function bandHeightFor(b) {
  if (!b.width || !b.height) return 660;
  // Upscale needed just to fill the width; allow up to MAX_UPSCALE (cropping the sides) for a taller band.
  const u = Math.max(1080 / b.width, Math.min(MAX_UPSCALE, 1500 / b.height));
  return Math.round(Math.min(1920, u * b.height));
}

// Sound effects, used sparingly and quietly: a pop as the hook appears, a soft
// whoosh into the reveal and the takeaway, and a pop when a diagram starts.
const WHOOSH_BEATS = new Set(['reveal', 'takeaway']);
function soundEffects(scenes) {
  const out = [{ file: 'sfx/pop.wav', from: 2, volume: 0.18 }];
  scenes.forEach((sc, i) => {
    if (i > 0 && WHOOSH_BEATS.has(sc.beat)) out.push({ file: 'sfx/whoosh.wav', from: Math.max(0, sc.from - 4), volume: 0.14 });
    if (sc.diagram) out.push({ file: 'sfx/pop.wav', from: sc.from, volume: 0.16 });
  });
  return out;
}

function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}

// Words with start/end seconds from ElevenLabs character alignment.
function wordsFromAlignment(al) {
  const words = [];
  let cur = null;
  al.characters.forEach((ch, i) => {
    if (/\s/.test(ch)) {
      if (cur) { words.push(cur); cur = null; }
      return;
    }
    if (!cur) cur = { text: '', start: al.character_start_times_seconds[i], end: 0 };
    cur.text += ch;
    cur.end = al.character_end_times_seconds[i];
  });
  if (cur) words.push(cur);
  return words;
}

// Map timed (normalized) words back onto the original script words.
function timeOriginalWords(original, alignment) {
  if (alignment) {
    const timed = wordsFromAlignment(alignment);
    // How many spoken words the text up to (and including) each script word became. Normalizing
    // growing prefixes of the whole text (not word by word) gives the same result as the voice
    // text, including phrases that span words and terms that become several words.
    const dict = loadDictionary();
    const count = (t) => normalizeForTTS(t, dict).split(/\s+/).filter(Boolean).length;
    const ends = [];
    let prefix = '';
    for (const w of original) {
      prefix = prefix ? `${prefix} ${w.text}` : w.text;
      ends.push(Math.max(ends.length ? ends[ends.length - 1] : 0, count(prefix)));
    }
    const total = ends[ends.length - 1];
    // If the counts still don't match the voice, spread the script words over the spoken words in proportion.
    const scale = total === timed.length ? 1 : timed.length / Math.max(1, total);
    if (scale !== 1) console.warn(`alignment: ${total} words expected, voice has ${timed.length}; mapping proportionally`);
    const out = original.map((w, i) => {
      const a = Math.min(timed.length - 1, Math.round((i ? ends[i - 1] : 0) * scale));
      const b = Math.min(timed.length - 1, Math.max(a, Math.round(ends[i] * scale) - 1));
      return { ...w, start: timed[a].start, end: timed[b].end };
    });
    if (timed.length) return out;
  }
  // Estimate: speaking rate + pauses after sentence ends.
  let t = 0.2;
  return original.map((w) => {
    const dur = (w.text.length + 1) / CHARS_PER_S;
    const start = t;
    t += dur;
    if (/[।?!]$|\.\.\.$/.test(w.text)) t += 0.35;
    else if (/[,—]$/.test(w.text)) t += 0.15;
    return { ...w, start, end: start + dur };
  });
}

// "big" (default): 4 words, large text. "compact": up to ~2 lines of smaller text, broken at sentence ends.
function chunkWords(words, style = 'big') {
  const compact = style === 'compact';
  const chunks = [];
  let cur = [];
  const flush = () => { if (cur.length) chunks.push(cur); cur = []; };
  const ends = (x) => /[।?!.]$/.test(x?.text ?? '');
  for (const [i, w] of words.entries()) {
    cur.push(w);
    const chars = cur.reduce((n, x) => n + x.text.length + 1, 0);
    // Compact: never leave a sentence's last one or two words alone on the next caption.
    const tailSoon = ends(words[i + 1]) || (ends(words[i + 2]) && !ends(words[i + 1]));
    if (compact ? ends(w) || (!tailSoon && (cur.length >= 9 || chars > 50 || (/[,:]$/.test(w.text) && chars > 30))) || cur.length >= 12
      : cur.length >= 4 || chars > 24 || /[।?!,—]$|\.\.\.$/.test(w.text)) flush();
  }
  flush();
  return chunks;
}

// Cover backgrounds rotate so the feed doesn't look identical every day.
export const COVER_THEMES = 4;

// Cover photos rotate least-recently-used: a photo never on a cover comes first, then the one
// used longest ago, so the same photo doesn't come back until the others have had a turn.
// `recent` lists earlier covers newest first; `avoid` lists photos Puran rejected for this reel.
export const COVER_LAYOUTS = ['classic', 'scene', 'bold', 'photo'];

export function chooseCover({ photos, pose, seed, recent = [], hasScene = false, avoid = [], prefer = null }) {
  // Rotate by look (outfit) first: a shirt seen on a recent cover waits until the others had a turn.
  const lookOf = (file) => photos.find((p) => p.file === file)?.look ?? file;
  const recentFiles = recent.map((r) => r.photo);
  const recentLooks = recentFiles.map(lookOf);
  const pool = photos.filter((p) => !avoid.includes(p.file) && !avoid.map(lookOf).includes(p.look ?? p.file));
  const list = pool.length ? pool : photos.filter((p) => !avoid.includes(p.file));
  const ranked = (list.length ? list : photos)
    .map((p, i) => {
      const lk = recentLooks.indexOf(p.look ?? p.file); // 0 = this outfit was on the last cover
      const fl = recentFiles.indexOf(p.file);
      const age = (lk === -1 ? 1000 : lk * 10) + (fl === -1 ? 5 : 0);
      return { p, score: age + (p.pose === pose ? 3 : 0) + ((seed + i * 7) % 3) };
    })
    .sort((a, b) => b.score - a.score);
  const photo = photos.find((p) => p.file === prefer) ?? ranked[0].p;
  const lastSame = recent.find((r) => r.photo === photo.file);
  let mirror = Boolean(photo.mirror_ok) && ((seed >> 3) & 1) === 1;
  if (lastSame) mirror = Boolean(photo.mirror_ok) && !lastSame.mirror;
  const recentThemes = recent.slice(0, COVER_THEMES - 1).map((r) => r.theme);
  let theme = seed % COVER_THEMES;
  for (let k = 0; k < COVER_THEMES && recentThemes.includes(theme); k++) theme = (theme + 1) % COVER_THEMES;
  // Layout: rotate, never the same as the last two covers; 'scene' needs a clip from the reel,
  // 'photo' needs the full (uncut) photo.
  const options = COVER_LAYOUTS.filter((l) => (l !== 'scene' || hasScene) && (l !== 'photo' || photo.full));
  const recentLayouts = recent.slice(0, 2).map((r) => r.layout);
  const forced = process.env.COVER_LAYOUT && options.includes(process.env.COVER_LAYOUT) ? process.env.COVER_LAYOUT : null;
  const layout = forced ?? [...options.slice(seed % options.length), ...options.slice(0, seed % options.length)].find((l) => !recentLayouts.includes(l)) ?? options[0];
  if (layout === 'photo') mirror = false; // a mirrored room looks odd
  const gaze = photo.gaze === 'camera' ? 'camera' : mirror ? (photo.gaze === 'right' ? 'left' : 'right') : photo.gaze;
  return { photo, mirror, theme, gaze, layout };
}

export function buildTimeline({ recentLooks, script, alignment, photos: allPhotos, broll = {}, voiceFile = null, musicFile = null, recentCovers = [], coverAvoid = [], coverPrefer = null, sfx = false }) {
  const seed = hash(script.id);
  // Cover-only photos (the newer studio set) never appear inside the reel itself.
  const photos = allPhotos.filter((p) => !p.cover_only);
  const byPose = (pose) => photos.filter((p) => p.pose === pose);
  const pick = (pose, i) => {
    const list = byPose(pose).length ? byPose(pose) : photos;
    return list[(seed + i) % list.length];
  };

  // Original words tagged with their scene.
  const original = [];
  for (const s of script.scenes) {
    for (const text of s.narration.split(/\s+/).filter(Boolean)) original.push({ text, sceneNo: s.no });
  }
  const timed = timeOriginalWords(original, alignment);
  const f = (sec) => Math.round(sec * FPS);

  const voiceEnd = timed[timed.length - 1].end + 0.4;
  const outroFrom = f(voiceEnd);
  const durationInFrames = outroFrom + f(OUTRO_S);

  const scenes = script.scenes.map((s, i) => {
    const ws = timed.filter((w) => w.sceneNo === s.no);
    const next = script.scenes[i + 1] && timed.find((w) => w.sceneNo === script.scenes[i + 1].no);
    const photo = pick(BEAT_POSE[s.beat] ?? 'neutral', i);
    return {
      no: s.no,
      beat: s.beat,
      onScreen: s.on_screen_text,
      photo: photo.file,
      bubble: photo.bubble ?? photo.file,
      gaze: photo.gaze,
      broll: broll[s.no]?.file ? { type: broll[s.no].type, file: broll[s.no].file, layout: layoutFor(broll[s.no]), band: bandHeightFor(broll[s.no]) } : null,
      graphic: broll[s.no]?.type === 'graphic' ? broll[s.no].emoji ?? '💡' : null,
      diagram: s.diagram ?? null,
      // App screen with camera moves (our own screenshots, see Screen in parts.jsx).
      screen: s.screen && broll[s.no]?.file && broll[s.no].type === 'image'
        ? { ...s.screen, file: broll[s.no].file, bg: s.screen.bg ? `screen-bg/${s.screen.bg.split('/').pop()}` : null }
        : null,
      from: i === 0 ? 0 : f(ws[0].start),
      to: next ? f(next.start) : outroFrom,
    };
  });
  for (const sc of scenes) if (sc.screen) sc.diagram = null; // a real screen beats a drawn diagram
  for (const sc of scenes) if (sc.diagram || sc.screen) sc.broll = null;
  // Faster cuts: split each scene across its main clip and extra shots, about every 2.6 s.
  for (const sc of scenes) {
    const b = broll[sc.no];
    if (!sc.broll) continue;
    const clips = [b, ...(b.extras ?? [])].map((c) => ({ type: c.type, file: c.file, layout: layoutFor(c), band: bandHeightFor(c) }));
    // Long scene, too few clips: cut to the scene's icon in between so no clip holds for ~10 s.
    const want = Math.round((sc.to - sc.from) / SHOT_FRAMES);
    if (clips.length < want && b.emoji && (sc.to - sc.from) > 2 * SHOT_FRAMES) {
      const icon = { type: 'graphic', emoji: b.emoji };
      if (clips.length === 1) clips.push(icon, { ...clips[0], resume: true });
      else clips.splice(1, 0, icon);
    }
    const n = Math.max(1, Math.min(clips.length, want));
    const len = (sc.to - sc.from) / n;
    sc.shots = clips.slice(0, n).map((c, k) => ({ ...c, from: Math.round(sc.from + k * len), to: Math.round(sc.from + (k + 1) * len) }));
  }

  const words = timed.map((w, i) => ({
    text: w.text,
    from: f(w.start),
    to: timed[i + 1] ? Math.max(f(w.end), f(timed[i + 1].start)) : f(w.end) + 6,
  }));
  const captionStyle = script.caption_style === 'compact' ? 'compact' : 'big';
  const chunks = chunkWords(words, captionStyle).map((ws) => ({ words: ws, from: ws[0].from, to: ws[ws.length - 1].to }));

  // The best-fitting main clip of the reel can be the cover's background.
  const bgScene = Object.values(broll).filter((b) => b?.file).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) + (b.type === 'video' ? 0.5 : 0) - (a.type === 'video' ? 0.5 : 0))[0];
  const coverPick = chooseCover({ photos: allPhotos, pose: script.cover.pose, seed, recent: recentCovers, hasScene: Boolean(bgScene), avoid: coverAvoid, prefer: coverPrefer });
  const coverPhoto = coverPick.photo;
  const outro = byPose('thumbs-up')[0] ?? photos[0];

  return {
    id: script.id,
    fps: FPS,
    durationInFrames,
    outroFrom,
    voiceFile,
    musicFile,
    cover: script.cover,
    coverPhoto: coverPhoto.file,
    coverGaze: coverPick.gaze,
    coverMirror: coverPick.mirror,
    coverTheme: coverPick.theme,
    coverLayout: coverPick.layout,
    coverBg: coverPick.layout === 'scene' ? { file: bgScene.file, type: bgScene.type } : null,
    coverAspect: coverPhoto.aspect ?? 0.76,
    coverHeadX: coverPhoto.head_cx ?? 0.5,
    coverScale: coverPhoto.cover_scale ?? 1,
    coverHeadTop: coverPhoto.head_top ?? 0.03,
    coverFade: Boolean(coverPhoto.fade_bottom),
    coverFull: coverPhoto.full ?? null,
    outroPhoto: outro.file,
    scenes,
    chunks,
    captionStyle,
    hookTo: Math.min(66, scenes[0]?.to ?? 66),
    sfx: sfx ? soundEffects(scenes) : [],
    estimated: !alignment,
    // Colour look: the one used longest ago among recent reels (script.look to force one).
    look: Number.isInteger(script.look) ? script.look : pickLook(recentLooks ?? [], script.id),
  };
}

// Least-recently-used look; ties broken by the reel id so it isn't always the same order.
function pickLook(recent, id) {
  const N = 6;
  const age = (i) => { const k = recent.indexOf(i); return k === -1 ? Infinity : k; };
  const order = [...Array(N).keys()].sort((a, b) => age(b) - age(a) || ((hash(id) + a) % N) - ((hash(id) + b) % N));
  return order[0];
}
