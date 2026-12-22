// Download the background music listed in brand/music/sources.json (Pixabay, no Content ID).
// Usage: npm run music
import { createWriteStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ROOT } from './lib.js';

const dir = join(ROOT, 'brand', 'music');
const { tracks } = JSON.parse(readFileSync(join(dir, 'sources.json'), 'utf8'));
let ok = 0;
for (const t of tracks) {
  const file = join(dir, t.file);
  if (existsSync(file) && statSync(file).size > 100_000) { ok++; continue; }
  try {
    const res = await fetch(t.url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: t.page } });
    if (!res.ok || !/audio|octet/.test(res.headers.get('content-type') ?? '')) throw new Error(`HTTP ${res.status} ${res.headers.get('content-type')}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
    ok++;
    console.log(`✓ ${t.title} — ${t.artist}`);
  } catch (e) {
    console.log(`✗ ${t.title} — ${t.artist}: ${e.message}\n   Download it by hand from ${t.page} and save as brand/music/${t.file}`);
  }
}
console.log(`${ok}/${tracks.length} tracks in brand/music`);
