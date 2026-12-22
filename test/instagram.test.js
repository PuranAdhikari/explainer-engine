import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'ig-'));
process.env.REELS_ROOT = root;
process.env.IG_TUNNEL = 'local';
const ig = await import('../src/instagram.js');

// Fake Graph API: records calls, fetches the video from the local link like Instagram would.
function fakeGraph({ failProcessing = false } = {}) {
  const calls = [];
  let polls = 0;
  const fetchFn = async (url, opts = {}) => {
    const u = new URL(String(url));
    const params = opts.body ? Object.fromEntries(new URLSearchParams(opts.body)) : Object.fromEntries(u.searchParams);
    calls.push({ path: u.pathname, method: opts.method ?? 'GET', params });
    const ok = (o) => ({ ok: true, status: 200, text: async () => JSON.stringify(o) });
    if (u.pathname.endsWith('/me')) return ok({ user_id: '1784', username: 'puranadhikari_' });
    if (u.pathname.endsWith('/1784/media')) {
      const v = await fetch(params.video_url);
      assert.equal(v.status, 200, 'video reachable through the link');
      return ok({ id: 'C1' });
    }
    if (u.pathname.endsWith('/C1')) { polls++; return ok({ status_code: failProcessing ? 'ERROR' : polls < 2 ? 'IN_PROGRESS' : 'FINISHED' }); }
    if (u.pathname.endsWith('/media_publish')) return ok({ id: 'M1' });
    if (u.pathname.endsWith('/M1')) return ok({ permalink: 'https://www.instagram.com/reel/abc/' });
    if (u.pathname.endsWith('/refresh_access_token')) return ok({ access_token: 'NEWTOKEN', expires_in: 5184000 });
    return { ok: false, status: 404, text: async () => '{"error":{"message":"unknown"}}' };
  };
  return { fetchFn, calls };
}

test('connect, publish a reel with caption, and keep the token out of errors', async () => {
  const { fetchFn, calls } = fakeGraph();
  assert.equal(await ig.setToken('IGTOKEN123', { fetchFn }), 'puranadhikari_');
  assert.ok(ig.instagramReady());
  const dir = join(root, 'output', 'r1');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'reel.mp4'), Buffer.alloc(1000));
  const r = await ig.publishReel(dir, 'Caption #NepaliTech', { fetchFn, pollMs: 5 });
  assert.equal(r.permalink, 'https://www.instagram.com/reel/abc/');
  const create = calls.find((c) => c.path.endsWith('/1784/media'));
  assert.equal(create.params.media_type, 'REELS');
  assert.equal(create.params.caption, 'Caption #NepaliTech');
  assert.equal(create.params.share_to_feed, 'true');
  assert.ok(calls.some((c) => c.path.endsWith('/media_publish') && c.params.creation_id === 'C1'));
});

test('processing error is reported without the token', async () => {
  const { fetchFn } = fakeGraph({ failProcessing: true });
  const dir = join(root, 'output', 'r1');
  await assert.rejects(ig.publishReel(dir, 'x', { fetchFn, pollMs: 5 }), (e) => /ERROR/.test(e.message) && !e.message.includes('IGTOKEN123'));
});

test('token refresh happens only when due', async () => {
  const { fetchFn } = fakeGraph();
  assert.equal(await ig.refreshTokenIfDue({ fetchFn }), false);
  assert.equal(await ig.refreshTokenIfDue({ fetchFn, days: 0 }), true);
  assert.equal(JSON.parse(readFileSync(join(root, 'secrets', 'instagram.json'), 'utf8')).token, 'NEWTOKEN');
});
