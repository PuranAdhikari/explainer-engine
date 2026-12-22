// Instagram auto-posting (Instagram API with Instagram Login — no Facebook Page needed).
//
// Instagram fetches the video from a public link (Instagram Login has no direct file upload),
// so for the few minutes of a post the reel and its cover are served from this Mac through a
// free, temporary Cloudflare link (`cloudflared tunnel --url …`, no account needed). The link
// has a random path, serves only those two files, and is closed as soon as Instagram has them.
//
// Token: a long-lived Instagram User token (60 days). Set it from Telegram with
// /instagram <token> (or INSTAGRAM_TOKEN in .env). The bot refreshes it weekly, so it never
// expires while the bot runs. Stored in secrets/instagram.json (git-ignored, never logged).

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.js';

const API = () => `https://graph.instagram.com/${process.env.IG_API_VERSION || 'v25.0'}`;
const SECRETS = () => join(ROOT, 'secrets');
const TOKEN_FILE = () => join(SECRETS(), 'instagram.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- token ----------

export function loadToken() {
  if (existsSync(TOKEN_FILE())) {
    try { return JSON.parse(readFileSync(TOKEN_FILE(), 'utf8')); } catch {}
  }
  return process.env.INSTAGRAM_TOKEN ? { token: process.env.INSTAGRAM_TOKEN, savedAt: null } : null;
}

function saveToken(data) {
  mkdirSync(SECRETS(), { recursive: true });
  writeFileSync(TOKEN_FILE(), JSON.stringify(data, null, 2), { mode: 0o600 });
}

export const instagramReady = () => Boolean(loadToken()?.token);

// Never let the token reach a log or a Telegram message.
const scrub = (s) => String(s).replace(/access_token=[^&\s"]+/g, 'access_token=…').replace(/IG[A-Za-z0-9_-]{40,}/g, '…');

async function call(fetchFn, method, path, params = {}) {
  const url = new URL(path.startsWith('http') ? path : `${API()}${path}`);
  const body = new URLSearchParams(params);
  const res = method === 'GET'
    ? await fetchFn(`${url}?${body}`)
    : await fetchFn(url, { method, body });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok || json.error) {
    const e = json.error ?? {};
    throw new Error(scrub(`Instagram ${res.status}: ${e.message ?? text.slice(0, 200)}${e.error_user_msg ? ` — ${e.error_user_msg}` : ''}`));
  }
  return json;
}

// Save a token sent from Telegram after checking it works; returns the account name.
export async function setToken(token, { fetchFn = fetch } = {}) {
  const me = await call(fetchFn, 'GET', '/me', { fields: 'user_id,username', access_token: token });
  saveToken({ token, userId: me.user_id ?? me.id, username: me.username, savedAt: new Date().toISOString(), refreshedAt: new Date().toISOString() });
  return me.username;
}

// Long-lived tokens last 60 days; refresh once a week (a token must be 24 h old to refresh).
export async function refreshTokenIfDue({ fetchFn = fetch, days = 7 } = {}) {
  const t = loadToken();
  if (!t?.token) return false;
  const last = Date.parse(t.refreshedAt ?? t.savedAt ?? 0) || 0;
  if (Date.now() - last < days * 86_400_000) return false;
  const r = await call(fetchFn, 'GET', 'https://graph.instagram.com/refresh_access_token', { grant_type: 'ig_refresh_token', access_token: t.token });
  saveToken({ ...t, token: r.access_token, refreshedAt: new Date().toISOString(), expiresIn: r.expires_in });
  return true;
}

export async function accountInfo({ fetchFn = fetch } = {}) {
  const t = loadToken();
  if (!t?.token) return null;
  const me = await call(fetchFn, 'GET', '/me', { fields: 'user_id,username', access_token: t.token });
  let quota = null;
  try {
    const q = await call(fetchFn, 'GET', `/${me.user_id ?? me.id}/content_publishing_limit`, { fields: 'quota_usage,config', access_token: t.token });
    quota = q.data?.[0] ?? null;
  } catch {}
  return { username: me.username, userId: me.user_id ?? me.id, quota, refreshedAt: t.refreshedAt };
}

// ---------- temporary public link ----------

export function cloudflaredInstalled() {
  return spawnSync('cloudflared', ['--version'], { stdio: 'ignore' }).status === 0;
}

// Serves only `files` ({name: path}) under a random path, through a Cloudflare quick tunnel.
export async function openTunnel(files, { timeoutMs = 60_000 } = {}) {
  const secret = randomBytes(16).toString('hex');
  const server = createServer((req, res) => {
    const name = decodeURIComponent((req.url ?? '').split('?')[0]).replace(`/${secret}/`, '');
    const file = req.url?.startsWith(`/${secret}/`) ? files[name] : null;
    if (!file || !existsSync(file)) { res.writeHead(404); return res.end(); }
    const type = file.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': statSync(file).size });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  // Tests: serve locally without Cloudflare.
  if (process.env.IG_TUNNEL === 'local') return { url: (name) => `http://127.0.0.1:${port}/${secret}/${encodeURIComponent(name)}`, close: () => server.close() };
  const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const close = () => { try { cf.kill(); } catch {} server.close(); };
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Cloudflare link did not open in time')), timeoutMs);
      const onData = (d) => {
        const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (m) { clearTimeout(timer); resolve(m[0]); }
      };
      cf.stdout.on('data', onData);
      cf.stderr.on('data', onData);
      cf.on('error', (e) => { clearTimeout(timer); reject(new Error(`cloudflared: ${e.message}`)); });
      cf.on('exit', (code) => { clearTimeout(timer); reject(new Error(`cloudflared stopped (${code})`)); });
    });
    // The new hostname can take a few seconds to resolve worldwide.
    const url = (name) => `${base}/${secret}/${encodeURIComponent(name)}`;
    for (let i = 0; i < 20; i++) {
      try { const r = await fetch(url(Object.keys(files)[0]), { method: 'HEAD' }); if (r.ok) break; } catch {}
      await sleep(3000);
    }
    return { url, close };
  } catch (e) {
    close();
    throw e;
  }
}

// ---------- publishing ----------

// Cover as JPEG (Instagram's cover_url expects JPEG).
function coverJpeg(dir) {
  const png = join(dir, 'cover.png');
  const jpg = join(dir, 'cover.jpg');
  if (!existsSync(png)) return null;
  if (!existsSync(jpg) || statSync(jpg).mtimeMs < statSync(png).mtimeMs) {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, '-q:v', '2', jpg]);
    if (r.status !== 0) return null;
  }
  return jpg;
}

/**
 * Publish dir/reel.mp4 as an Instagram Reel. Returns { id, permalink }.
 * `log` gets short progress lines; fetchFn/tunnel are injectable for tests.
 */
export async function publishReel(dir, caption, { fetchFn = fetch, tunnel = openTunnel, log = () => {}, pollMs = Number(process.env.IG_POLL_MS || 10_000), maxWaitMs = 15 * 60_000 } = {}) {
  const t = loadToken();
  if (!t?.token) throw new Error('Instagram is not connected. Send /instagram <token> in Telegram.');
  const video = join(dir, 'reel.mp4');
  if (!existsSync(video)) throw new Error(`No reel.mp4 in ${dir}`);
  const cover = coverJpeg(dir);
  const userId = t.userId ?? (await call(fetchFn, 'GET', '/me', { fields: 'user_id', access_token: t.token })).user_id;

  const link = await tunnel(cover ? { 'reel.mp4': video, 'cover.jpg': cover } : { 'reel.mp4': video });
  try {
    log('Uploading to Instagram…');
    const params = { media_type: 'REELS', video_url: link.url('reel.mp4'), caption, share_to_feed: 'true', access_token: t.token };
    if (cover) params.cover_url = link.url('cover.jpg');
    const container = await call(fetchFn, 'POST', `/${userId}/media`, params);
    const started = Date.now();
    let status = 'IN_PROGRESS';
    while (Date.now() - started < maxWaitMs) {
      await sleep(pollMs);
      const s = await call(fetchFn, 'GET', `/${container.id}`, { fields: 'status_code,status', access_token: t.token });
      status = s.status_code;
      if (status === 'FINISHED') break;
      if (status === 'ERROR' || status === 'EXPIRED') throw new Error(`Instagram could not process the video (${status}${s.status ? `: ${s.status}` : ''})`);
    }
    if (status !== 'FINISHED') throw new Error('Instagram took too long to process the video');
    const pub = await call(fetchFn, 'POST', `/${userId}/media_publish`, { creation_id: container.id, access_token: t.token });
    let permalink = null;
    try { permalink = (await call(fetchFn, 'GET', `/${pub.id}`, { fields: 'permalink', access_token: t.token })).permalink; } catch {}
    return { id: pub.id, permalink };
  } finally {
    link.close();
  }
}
