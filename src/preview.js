// Make a smaller copy of a reel for Telegram (bots can upload up to 50 MB).
// Uses system ffmpeg if present, otherwise the ffmpeg bundled with Remotion.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.js';

const LIMIT = 48 * 1024 * 1024;

function ffmpeg(args) {
  const sys = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  if (sys.status === 0) return spawnSync('ffmpeg', args, { stdio: 'inherit' });
  return spawnSync('npx', ['remotion', 'ffmpeg', ...args], { stdio: 'inherit', cwd: join(ROOT, 'render') });
}

// Returns a path to a file Telegram will accept (the reel itself if small enough).
export function telegramVideo(reelPath) {
  if (statSync(reelPath).size <= LIMIT) return reelPath;
  const out = reelPath.replace(/\.mp4$/, '.preview.mp4');
  if (existsSync(out) && statSync(out).mtimeMs > statSync(reelPath).mtimeMs) return out;
  const r = ffmpeg(['-y', '-loglevel', 'error', '-i', reelPath, '-vf', 'scale=720:1280', '-c:v', 'libx264', '-crf', '26', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '128k', out]);
  if (r.status !== 0 || !existsSync(out)) return null;
  return statSync(out).size <= LIMIT ? out : null;
}

// Full-HD file for posting from the phone. Keeps the original if it fits Telegram's
// 50 MB limit; otherwise re-encodes at 1080x1920 with a quality that fits.
export function postableVideo(reelPath) {
  if (statSync(reelPath).size <= LIMIT) return reelPath;
  const out = reelPath.replace(/\.mp4$/, '.post.mp4');
  if (existsSync(out) && statSync(out).mtimeMs > statSync(reelPath).mtimeMs && statSync(out).size <= LIMIT) return out;
  for (const crf of ['20', '23', '26']) {
    const r = ffmpeg(['-y', '-loglevel', 'error', '-i', reelPath, '-c:v', 'libx264', '-crf', crf, '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '160k', out]);
    if (r.status === 0 && existsSync(out) && statSync(out).size <= LIMIT) return out;
  }
  return null;
}
