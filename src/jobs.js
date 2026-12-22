// Small persistent state for the bot: one job.json per reel + a global state.json.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.js';

export const OUTPUT = join(ROOT, 'output');
const STATE = join(OUTPUT, 'state.json');

export function loadState() {
  if (!existsSync(STATE)) return { lastIdeasDate: null, recent: [], awaiting: null, options: [] };
  return JSON.parse(readFileSync(STATE, 'utf8'));
}

export function saveState(state) {
  mkdirSync(OUTPUT, { recursive: true });
  writeFileSync(STATE, JSON.stringify(state, null, 2));
}

export function jobDir(id) {
  return join(OUTPUT, id);
}

export function loadJob(id) {
  const p = join(jobDir(id), 'job.json');
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

export function saveJob(job) {
  mkdirSync(jobDir(job.id), { recursive: true });
  job.updatedAt = new Date().toISOString();
  writeFileSync(join(jobDir(job.id), 'job.json'), JSON.stringify(job, null, 2));
  return job;
}

export function listJobs() {
  if (!existsSync(OUTPUT)) return [];
  return readdirSync(OUTPUT)
    .map((d) => loadJob(d))
    .filter(Boolean)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

// Pillars of the last published/approved reels, newest last.
export function recentPillars(n = 3) {
  return listJobs()
    .filter((j) => ['approved', 'ready_to_post', 'scheduled', 'published', 'posted'].includes(j.status))
    .slice(0, n)
    .map((j) => j.pillar)
    .reverse();
}

export function careerUsedThisWeek() {
  const weekAgo = Date.now() - 7 * 864e5;
  return listJobs().some((j) => j.pillar === 'career' && ['approved', 'ready_to_post', 'scheduled', 'published', 'posted'].includes(j.status) && Date.parse(j.updatedAt) > weekAgo);
}
