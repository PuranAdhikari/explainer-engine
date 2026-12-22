// Render a reel (MP4) and its cover (PNG).
// Usage:
//   node scripts/render.mjs ../output/<id>              # uses script.json + voice.mp3 + voice.alignment.json
//   node scripts/render.mjs ../samples/01-airport-wifi.json --out ../output/preview   # no voice: estimated timing, silent
// Options: --cover-only, --still <frame> (render one reel frame as PNG for checking)

import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildTimeline } from './timeline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const RENDER = resolve(here, '..');
const ROOT = resolve(RENDER, '..');

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' }, 'cover-only': { type: 'boolean' }, preview: { type: 'boolean' }, still: { type: 'string' }, 'no-voice': { type: 'boolean' }, frames: { type: 'string' } },
});
const target = positionals[0];
if (!target) {
  console.error('Usage: node scripts/render.mjs <output/<id> | script.json> [--out dir] [--cover-only] [--still frame]');
  process.exit(1);
}

const isDir = statSync(target).isDirectory();
const scriptPath = isDir ? join(target, 'script.json') : target;
const outDir = resolve(opts.out ?? (isDir ? target : join(ROOT, 'output', basename(target, '.json'))));
mkdirSync(outDir, { recursive: true });

const script = JSON.parse(readFileSync(scriptPath, 'utf8'));
const alignPath = join(dirname(scriptPath), 'voice.alignment.json');
const voicePath = join(dirname(scriptPath), 'voice.mp3');
const useVoice = !opts['no-voice'];
const alignment = useVoice && existsSync(alignPath) ? JSON.parse(readFileSync(alignPath, 'utf8')) : null;
const photos = JSON.parse(readFileSync(join(ROOT, 'brand', 'photos', 'manifest.json'), 'utf8')).photos;

// Public folder for this job: photos, voice, one music track.
const pub = join(tmpdir(), `reels-public-${script.id}`);
mkdirSync(pub, { recursive: true });
cpSync(join(ROOT, 'brand', 'photos', 'cutouts'), join(pub, 'cutouts'), { recursive: true });
if (existsSync(join(ROOT, 'brand', 'photos', 'full'))) cpSync(join(ROOT, 'brand', 'photos', 'full'), join(pub, 'full'), { recursive: true });
if (existsSync(join(ROOT, 'brand', 'photos', 'bubbles'))) cpSync(join(ROOT, 'brand', 'photos', 'bubbles'), join(pub, 'bubbles'), { recursive: true });
let voiceFile = null;
if (useVoice && existsSync(voicePath)) { cpSync(voicePath, join(pub, 'voice.mp3')); voiceFile = 'voice.mp3'; }
if (useVoice && voiceFile && !alignment) console.warn('voice.mp3 found but no voice.alignment.json — captions will not be in sync. Re-run npm run voice.');
let musicFile = null;
const musicDir = join(ROOT, 'brand', 'music');
if (existsSync(musicDir)) {
  const tracks = readdirSync(musicDir).filter((f) => /\.(mp3|m4a|wav|aac)$/i.test(f)).sort();
  if (tracks.length) {
    const pickIdx = [...script.id].reduce((n, c) => n + c.charCodeAt(0), 0) % tracks.length;
    cpSync(join(musicDir, tracks[pickIdx]), join(pub, `music-${tracks[pickIdx]}`));
    musicFile = `music-${tracks[pickIdx]}`;
  }
}

let broll = {};
const brollPath = join(dirname(scriptPath), 'broll.json');
if (existsSync(brollPath)) {
  broll = JSON.parse(readFileSync(brollPath, 'utf8'));
  cpSync(join(dirname(scriptPath), 'broll'), join(pub, 'broll'), { recursive: true });
  // Backgrounds for app-screen scenes (scene.screen.bg, a project path such as brand/kepler/x.mp4).
  for (const s of script.scenes ?? []) {
    const bg = s.screen?.bg && join(ROOT, s.screen.bg);
    if (bg && existsSync(bg)) { mkdirSync(join(pub, 'screen-bg'), { recursive: true }); cpSync(bg, join(pub, 'screen-bg', basename(bg))); }
  }
}

// Every earlier cover, newest first: photos rotate least-recently-used.
const recentCovers = [];
const recentLooks = []; // newest first
const outputRoot = join(ROOT, 'output');
if (existsSync(outputRoot)) {
  const others = readdirSync(outputRoot)
    .map((d) => join(outputRoot, d, 'timeline.json'))
    .filter((f) => existsSync(f) && dirname(f) !== outDir && !f.includes(script.id))
    .map((f) => ({ f, t: statSync(f).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { f } of others) {
    try {
      const t = JSON.parse(readFileSync(f, 'utf8'));
      if (Number.isInteger(t.look)) recentLooks.push(t.look);
      if (t.coverPhoto) recentCovers.push({ photo: t.coverPhoto, mirror: Boolean(t.coverMirror), theme: t.coverTheme ?? -1, layout: t.coverLayout ?? 'classic' });
    } catch {}
  }
}
// Sound effects (made by scripts/make-sfx.py, ours, no licence needed).
const sfxDir = join(ROOT, 'brand', 'sfx');
const sfx = existsSync(join(sfxDir, 'whoosh.wav')) && existsSync(join(sfxDir, 'pop.wav'));
if (sfx) cpSync(sfxDir, join(pub, 'sfx'), { recursive: true });
// Photos Puran turned down for this reel's cover (🔀 Different photo in Telegram).
// A style Puran picked (🎨 Different style) wins over the rotation.
let coverAvoid = [];
let coverPrefer = null;
try {
  const job = JSON.parse(readFileSync(join(outDir, 'job.json'), 'utf8'));
  coverAvoid = job.coverAvoid ?? [];
  coverPrefer = job.coverPhoto ?? null;
  if (job.coverLayout && !process.env.COVER_LAYOUT) process.env.COVER_LAYOUT = job.coverLayout;
} catch {}
// A product logo for the cover (job.coverLogo, a project path), shown instead of the topic emoji.
let coverLogo = null;
try {
  const job = JSON.parse(readFileSync(join(outDir, 'job.json'), 'utf8'));
  const src = job.coverLogo && join(ROOT, job.coverLogo);
  if (src && existsSync(src)) { coverLogo = `cover-logo${src.slice(src.lastIndexOf('.'))}`; cpSync(src, join(pub, coverLogo)); }
} catch {}
const timeline = buildTimeline({ recentLooks, script, alignment, photos, broll, voiceFile, musicFile, recentCovers, coverAvoid, coverPrefer, sfx });
writeFileSync(join(outDir, 'timeline.json'), JSON.stringify(timeline, null, 2));
if (!alignment) console.log('No voice alignment found: using estimated timing (silent preview).');

const serveUrl = await bundle({ entryPoint: join(RENDER, 'src', 'index.jsx'), publicDir: pub });
if (coverLogo) timeline.coverLogo = coverLogo;
const inputProps = { timeline };
const browserExecutable = process.env.BROWSER_EXECUTABLE || null;

const cover = await selectComposition({ serveUrl, id: 'Cover', inputProps, browserExecutable });
await renderStill({ composition: cover, serveUrl, output: join(outDir, 'cover.png'), inputProps, browserExecutable });
console.log(`cover  -> ${join(outDir, 'cover.png')}`);
if (opts['cover-only']) process.exit(0);

const reel = await selectComposition({ serveUrl, id: 'Reel', inputProps, browserExecutable });
if (opts.still) {
  for (const frame of opts.still.split(',').map(Number)) {
    await renderStill({ composition: reel, serveUrl, frame, output: join(outDir, `frame-${frame}.png`), inputProps, browserExecutable });
    console.log(`frame  -> ${join(outDir, `frame-${frame}.png`)}`);
  }
  process.exit(0);
}
await renderMedia({
  composition: reel,
  serveUrl,
  codec: 'h264',
  // --preview: half size, fast encode, separate file (for checking visuals before paying for the voice).
  crf: opts.preview ? 23 : 17,
  x264Preset: opts.preview ? 'veryfast' : 'slow',
  ...(opts.preview ? { scale: 0.5 } : {}),
  audioBitrate: '192k',
  outputLocation: join(outDir, opts.preview ? 'reel-preview.mp4' : 'reel.mp4'),
  inputProps,
  browserExecutable,
  ...(opts.frames ? { frameRange: opts.frames.split('-').map(Number) } : {}),
  onProgress: ({ progress }) => process.stdout.write(`\rrendering ${(progress * 100).toFixed(0)}%`),
});
console.log(`\nreel   -> ${join(outDir, opts.preview ? 'reel-preview.mp4' : 'reel.mp4')} (${(timeline.durationInFrames / timeline.fps).toFixed(1)} s)`);
