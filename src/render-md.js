// Render a script.json as readable markdown (also used for the Telegram preview later).
// Usage: node src/render-md.js output/<id>/script.json  (prints markdown)

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateScript } from './lib.js';

export function renderMarkdown(s, result = validateScript(s)) {
  const lines = [];
  lines.push(`# ${s.question}`);
  lines.push('');
  lines.push(`**Pillar:** ${s.pillar} · **Take:** ${s.take} · **Narration:** ${result.chars} characters (~${Math.round(result.chars / 15)} s)`);
  if (!result.ok) lines.push('', `> ⚠️ Validation: ${result.errors.join('; ')}`);
  lines.push('', '## Script', '');
  for (const sc of s.scenes) {
    lines.push(`**${sc.no}. ${sc.beat}** — _${sc.on_screen_text}_`);
    lines.push('');
    lines.push(sc.narration);
    lines.push('');
    lines.push(`<sub>Visual: ${sc.visual_cue.type} — ${sc.visual_cue.description}${sc.visual_cue.stock_query ? ` (stock: "${sc.visual_cue.stock_query}")` : ''}</sub>`);
    lines.push('');
  }
  lines.push('## Cover', '');
  lines.push(s.cover.headline_lines.map((l) => `> ${l}`).join('\n'));
  lines.push('', `Highlight: **${s.cover.highlight_word}**${s.cover.accent_word ? ` · Accent: **${s.cover.accent_word}**` : ''} · Icon: ${s.cover.icon} · Pose: ${s.cover.pose}`, '');
  lines.push('## Captions', '');
  for (const p of ['facebook', 'instagram', 'tiktok']) {
    lines.push(`**${p}**`, '', s.captions[p], '', s.hashtags[p].join(' '), '');
  }
  lines.push('## Fact check', '', '| Claim | Confidence | Evidence |', '| --- | --- | --- |');
  for (const f of s.fact_check) lines.push(`| ${f.claim} | ${f.confidence} | ${f.evidence} |`);
  if (s.criticisms?.length) {
    lines.push('', '## Possible criticisms', '');
    for (const c of s.criticisms) lines.push(`- ${c}`);
  }
  return lines.join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const s = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  process.stdout.write(renderMarkdown(s));
}
