// One way to ask Claude, two ways to pay for it:
//   LLM_PROVIDER=claude-code  -> runs the Claude Code CLI (`claude -p`) logged in with your
//                                Claude subscription (Pro/Max). Counts against the same usage
//                                limits as claude.ai; no API bill.
//   LLM_PROVIDER=api          -> the Anthropic API with ANTHROPIC_API_KEY (pay per token).
// Default: claude-code when no API key is set, otherwise api.

import 'dotenv/config';
import Anthropic from '@anthropic-ai/sdk';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addAnthropic, emptyUsage } from './usage.js';

export const provider = () => process.env.LLM_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'api' : 'claude-code');
export const usingSubscription = () => provider() === 'claude-code';

let apiClient;
const api = () => (apiClient ??= new Anthropic());

/**
 * @param {object} p
 * @param {string} p.system
 * @param {{role:'user'|'assistant', content:string}[]} p.messages  last one is the user's
 * @param {string} p.model
 * @param {number} [p.maxTokens]
 * @param {number} [p.webSearch]   max web searches (0 = none)
 * @param {{type:string, data:string}[]} [p.images]  base64 images to look at (sent with the last message)
 * @param {boolean} [p.cache]       cache the system prompt (API only)
 * @returns {Promise<{text:string, usage:object, model:string, stop:string}>}
 */
export async function complete(p) {
  return usingSubscription() ? viaClaudeCode(p) : viaApi(p);
}

// ---------- Anthropic API ----------

async function viaApi({ system, messages, model, maxTokens = 4000, webSearch = 0, images = [], cache = false }) {
  const usage = emptyUsage();
  const msgs = messages.map((m, i) => {
    if (i !== messages.length - 1 || !images.length) return m;
    return { role: m.role, content: [{ type: 'text', text: m.content }, ...images.flatMap((img, k) => [
      { type: 'text', text: `#${k + 1}` },
      { type: 'image', source: { type: 'base64', media_type: img.type, data: img.data } },
    ])] };
  });
  const sys = cache ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] : system;
  const tools = webSearch ? [{ type: 'web_search_20250305', name: 'web_search', max_uses: webSearch }] : undefined;
  let res = await api().messages.create({ model, max_tokens: maxTokens, system: sys, messages: msgs, ...(tools ? { tools } : {}) });
  addAnthropic(usage, res.usage);
  const content = [...res.content];
  for (let i = 0; res.stop_reason === 'pause_turn' && i < 4; i++) {
    res = await api().messages.create({ model, max_tokens: maxTokens, system: sys, messages: [...msgs, { role: 'assistant', content }], ...(tools ? { tools } : {}) });
    addAnthropic(usage, res.usage);
    content.push(...res.content);
  }
  // With web search, the answer is the text after the last search result.
  let last = -1;
  content.forEach((b, i) => { if (b.type === 'web_search_tool_result') last = i; });
  const text = content.slice(last + 1).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  return { text, usage, model, stop: res.stop_reason };
}

// ---------- Claude Code CLI (subscription) ----------

const CLAUDE = () => process.env.CLAUDE_BIN || 'claude';
const ccModel = (m) => (/haiku/i.test(m) ? 'haiku' : /opus/i.test(m) ? 'opus' : /sonnet/i.test(m) ? 'sonnet' : m);

function transcript(messages) {
  if (messages.length === 1) return messages[0].content;
  const earlier = messages.slice(0, -1).map((m) => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n\n');
  return `Our conversation so far:\n\n${earlier}\n\nNow answer this latest message:\n\n${messages.at(-1).content}`;
}

async function viaClaudeCode({ system, messages, model, webSearch = 0, images = [] }) {
  // Work in an empty temp folder so no project files, CLAUDE.md or MCP servers are loaded.
  const dir = mkdtempSync(join(tmpdir(), 'reels-cc-'));
  try {
    let prompt = transcript(messages);
    if (images.length) {
      const names = images.map((img, k) => {
        const ext = img.type.split('/')[1].replace('jpeg', 'jpg');
        const f = `${k + 1}.${ext}`;
        writeFileSync(join(dir, f), Buffer.from(img.data, 'base64'));
        return f;
      });
      prompt += `\n\nThe candidate images are these files in the current folder, in order: ${names.join(', ')}. Open each one with the Read tool before answering (image #N is file N).`;
    }
    // Only the tools this call needs (none for plain writing), so nothing else can run
    // and no tool descriptions are sent.
    const tools = [...(webSearch ? ['WebSearch', 'WebFetch'] : []), ...(images.length ? ['Read'] : [])];
    const sysFile = join(dir, '.system-prompt.txt');
    writeFileSync(sysFile, system);
    const args = [
      '-p', '--output-format', 'json', '--model', ccModel(model),
      '--system-prompt-file', sysFile,
      '--tools', tools.join(','),
      ...(tools.length ? ['--allowedTools', tools.join(',')] : []),
      '--permission-mode', 'dontAsk', // anything that would need approval is refused
      '--strict-mcp-config',
      ...(webSearch ? ['--max-turns', String(2 + webSearch * 2)] : []),
    ];
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // or the CLI would bill the API instead of the subscription
    const out = await run(CLAUDE(), args, prompt, dir, env);
    let data;
    try {
      data = JSON.parse(out.stdout.trim().split('\n').filter((l) => l.startsWith('{')).at(-1) ?? '{}');
    } catch {
      throw new Error(`Claude Code returned no JSON: ${(out.stderr || out.stdout).slice(0, 300)}`);
    }
    if (data.is_error || (data.subtype && data.subtype !== 'success')) {
      throw new Error(`Claude (subscription) failed: ${String(data.result ?? data.subtype ?? out.stderr).slice(0, 300)}`);
    }
    const usage = addAnthropic(emptyUsage(), data.usage);
    return { text: String(data.result ?? ''), usage, model: `subscription:${ccModel(model)}`, stop: 'end_turn' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function run(cmd, args, input, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill('SIGINT'); }, Number(process.env.CLAUDE_TIMEOUT_MS || 600_000));
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT'
        ? new Error('Claude Code is not installed or not on PATH. Install it (see README: "Use your Claude subscription") or set CLAUDE_BIN.')
        : e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) reject(new Error(`claude exited ${code}: ${stderr.slice(0, 300)}`));
      else resolve({ stdout, stderr, code });
    });
    child.stdin.end(input);
  });
}
