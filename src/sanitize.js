// Make a script from the model safe to validate and produce, whatever small mistakes
// the model made: stray fields, fields in the wrong place, a revision appended instead
// of merged, scene numbers out of order, an over-long label. Content is never invented
// except for harmless defaults (a visual description copied from the search words).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.js';

let SCHEMA;
const schema = () => (SCHEMA ??= JSON.parse(readFileSync(join(ROOT, 'schema', 'script.schema.json'), 'utf8')));

// Drop every property the schema doesn't allow, at any depth.
function prune(value, sch) {
  if (!sch || value == null) return value;
  if (sch.type === 'array' && Array.isArray(value)) return value.map((v) => prune(v, sch.items));
  if (sch.type === 'object' && typeof value === 'object' && !Array.isArray(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (sch.properties?.[k]) out[k] = prune(v, sch.properties[k]);
      else if (sch.additionalProperties !== false) out[k] = v;
    }
    return out;
  }
  return value;
}

const cut = (s, n) => {
  s = String(s ?? '').trim();
  if (s.length <= n) return s;
  const at = s.lastIndexOf(' ', n - 1);
  return (at > n * 0.5 ? s.slice(0, at) : s.slice(0, n - 1)).trim() + '…';
};
const tag = (t) => (String(t).startsWith('#') ? String(t) : `#${t}`).replace(/\s+/g, '');

// A revision that was appended (unnumbered copies after the numbered scenes) is folded back.
function foldLooseScenes(scenes) {
  const numbered = scenes.filter((x) => x.no != null);
  const loose = scenes.filter((x) => x.no == null);
  if (!loose.length || !numbered.length) return scenes;
  const fixed = numbered.map((sc) => structuredClone(sc));
  loose.forEach((sc, k) => {
    const same = fixed.filter((x) => x.beat === sc.beat);
    const target = same.length === 1 ? same[0] : loose.length === numbered.length ? fixed[k] : null;
    if (target) Object.assign(target, { ...sc, no: target.no, visual_cue: { ...target.visual_cue, ...(sc.visual_cue ?? {}) } });
  });
  return fixed;
}

function fixScene(input) {
  const sc = { ...input };
  const vc = sc.visual_cue && typeof sc.visual_cue === 'object' ? { ...sc.visual_cue } : {};
  // Visual fields written on the scene itself belong inside visual_cue.
  for (const k of ['stock_query', 'stock_alternatives', 'description', 'type']) {
    if (k in sc) {
      if (vc[k] == null) vc[k] = sc[k];
      delete sc[k];
    }
  }
  vc.type = 'broll';
  if (typeof vc.stock_alternatives === 'string') vc.stock_alternatives = [vc.stock_alternatives];
  vc.stock_alternatives = (vc.stock_alternatives ?? []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 3);
  if (!vc.stock_query) vc.stock_query = vc.stock_alternatives.shift() ?? String(vc.description ?? '').split(/\s+/).slice(0, 4).join(' ');
  if (!vc.description) vc.description = vc.stock_query;
  sc.visual_cue = vc;
  if (sc.on_screen_text != null) sc.on_screen_text = cut(sc.on_screen_text, 40);

  // Diagram: accept "steps" for "nodes"; drop it rather than fail if it's unusable.
  if (sc.diagram) {
    const d = sc.diagram;
    const nodes = (Array.isArray(d.nodes) ? d.nodes : Array.isArray(d.steps) ? d.steps : [])
      .filter((n) => n && (n.label || n.text))
      .slice(0, 4)
      .map((n) => ({ icon: cut(n.icon ?? n.emoji ?? '•', 24), label: cut(n.label ?? n.text, 18) }));
    const style = ['stack', 'flow', 'steps', 'counter'].includes(d.style) ? d.style : undefined;
    const isCounter = style === 'counter' && Number.isFinite(Number(d.to));
    if (nodes.length < (isCounter ? 1 : 2)) delete sc.diagram;
    else {
      sc.diagram = { nodes };
      if (style) sc.diagram.style = style;
      if (isCounter) { sc.diagram.from = Number(d.from ?? 0); sc.diagram.to = Number(d.to); }
      for (const k of ['prefix', 'suffix', 'token']) if (typeof d[k] === 'string') sc.diagram[k] = d[k];
      const a = Number(d.alert);
      if (Number.isInteger(a) && a >= 0 && a < nodes.length) sc.diagram.alert = a;
    }
  }
  return sc;
}

// A sentence that ends on an English word (or number/symbol) takes a full stop, not "।".
export function fixStops(text) {
  return typeof text === 'string' ? text.replace(/([A-Za-z0-9)\]'"%✓])\s*।/g, '$1.') : text;
}

export function sanitizeScript(input) {
  if (!input || typeof input !== 'object') return input;
  let s = structuredClone(input);
  if (Array.isArray(s.scenes)) {
    s.scenes = foldLooseScenes(s.scenes).map(fixScene);
    s.scenes.sort((a, b) => (a.no ?? 99) - (b.no ?? 99));
    // Numbers must be 1..n with no gaps or repeats.
    const nos = s.scenes.map((x) => x.no);
    if (nos.some((n, i) => n !== i + 1)) s.scenes.forEach((x, i) => { x.no = i + 1; });
  }
  for (const sc of s.scenes ?? []) for (const k of ['narration', 'on_screen_text']) sc[k] = fixStops(sc[k]);
  for (const k of ['take', 'question']) s[k] = fixStops(s[k]);
  if (s.captions) for (const k of Object.keys(s.captions)) s.captions[k] = fixStops(s.captions[k]);
  if (s.youtube?.description) s.youtube.description = fixStops(s.youtube.description);
  if (s.hashtags && typeof s.hashtags === 'object') {
    for (const k of Object.keys(s.hashtags)) if (Array.isArray(s.hashtags[k])) s.hashtags[k] = s.hashtags[k].map(tag);
  }
  if (s.youtube?.hashtags) s.youtube.hashtags = s.youtube.hashtags.map(tag).slice(0, 5);
  if (s.youtube?.title) s.youtube.title = cut(s.youtube.title, 100);
  s = prune(s, schema());
  return s;
}
