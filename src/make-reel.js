// One command: script.json -> voice -> stock clips -> rendered reel.
// Usage:
//   node src/make-reel.js output/<id>                 # uses output/<id>/script.json
//   node src/make-reel.js samples/01-airport-wifi.json  # copies the sample into output/<sample-name>/ first
// Options:
//   --revoice   regenerate the voice even if voice.mp3 exists (after editing the script)
//   --reclips   re-pick all stock clips even if broll.json exists
//   --no-voice  silent preview with estimated timing (no ElevenLabs credits used)

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { sanitizeScript } from './sanitize.js';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, narration } from './lib.js';
import { loadDictionary, normalizeForTTS } from './normalize.js';

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    revoice: { type: 'boolean', default: false },
    reclips: { type: 'boolean', default: false },
    'no-voice': { type: 'boolean', default: false },
  },
});

const target = positionals[0];
if (!target) {
  console.error('Usage: node src/make-reel.js <output/<id> | samples/x.json> [--revoice] [--reclips] [--no-voice]');
  process.exit(1);
}

let dir = target;
if (!statSync(target).isDirectory()) {
  dir = join(ROOT, 'output', basename(target, '.json'));
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, 'script.json')) || opts.revoice) copyFileSync(target, join(dir, 'script.json'));
}
const script = join(dir, 'script.json');

function step(label, args) {
  console.log(`\n=== ${label} ===`);
  const r = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: ROOT });
  if (r.status !== 0) {
    console.error(`\n${label} failed — fix the error above and re-run; finished steps are skipped.`);
    process.exit(r.status ?? 1);
  }
}

// Tidy small model mistakes (stray fields, numbering) before checking.
{
  const raw = JSON.parse(readFileSync(script, 'utf8'));
  const clean = sanitizeScript(raw);
  if (JSON.stringify(clean) !== JSON.stringify(raw)) writeFileSync(script, `${JSON.stringify(clean, null, 2)}\n`);
}
step('Check script', [join(ROOT, 'src', 'validate.js'), script]);

// The voice is redone automatically when what it would say changed (e.g. a new pronunciation via /say).
function voiceOutdated() {
  const said = join(dir, 'voice.text.txt');
  if (!existsSync(said)) return false;
  const now = normalizeForTTS(narration(JSON.parse(readFileSync(script, 'utf8'))), loadDictionary());
  const changed = now !== readFileSync(said, 'utf8');
  if (changed) console.log('\n(the words the voice would say changed since it was made — redoing the voice)');
  return changed;
}

if (opts['no-voice']) {
  console.log('\n=== Voice === skipped (--no-voice): silent preview with estimated timing');
} else if (opts.revoice || !existsSync(join(dir, 'voice.mp3')) || voiceOutdated()) {
  step('Voice (ElevenLabs)', [join(ROOT, 'src', 'tts.js'), script]);
} else {
  console.log('\n=== Voice === already done (use --revoice after editing the script)');
}

if (opts.reclips || !existsSync(join(dir, 'broll.json'))) {
  if (opts.reclips) rmSync(join(dir, 'broll-candidates.json'), { force: true });
  step('Stock clips (search + AI fit check)', [join(ROOT, 'src', 'fetch-broll.js'), dir]);
} else {
  console.log('\n=== Stock clips === already done (use --reclips to pick again)');
}

const renderArgs = [join(ROOT, 'render', 'scripts', 'render.mjs'), dir];
if (opts['no-voice']) renderArgs.push('--no-voice');
step('Render (Remotion)', renderArgs);

console.log(`\nDone: ${join(dir, 'reel.mp4')} and ${join(dir, 'cover.png')}`);
