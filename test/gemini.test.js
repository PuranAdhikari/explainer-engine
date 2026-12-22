import test from 'node:test';
import assert from 'node:assert/strict';

test('gemini: request shape and response parsing', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  const { geminiComplete } = await import('../src/gemini.js');
  let sent;
  globalThis.fetch = async (url, opts) => {
    sent = { url, opts, body: JSON.parse(opts.body) };
    return { ok: true, status: 200, json: async () => ({
      candidates: [{ content: { parts: [{ text: 'thinking...', thought: true }, { text: '{"ok":1}' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 },
    }) };
  };
  const r = await geminiComplete({ system: 'SYS', messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }] });
  assert.match(sent.url, /models\/gemini-4-hydrogen:generateContent$/);
  assert.equal(sent.opts.headers['x-goog-api-key'], 'test-key');
  assert.equal(sent.body.systemInstruction.parts[0].text, 'SYS');
  assert.deepEqual(sent.body.contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.equal(r.text, '{"ok":1}');
  assert.equal(r.usage.input, 100);
  assert.equal(r.usage.output, 25);
});
