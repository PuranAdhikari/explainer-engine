import test from 'node:test';
import assert from 'node:assert/strict';
import { addAnthropic, costOf, emptyUsage } from '../src/usage.js';

test('cost adds tokens, cache and searches at the right rates', () => {
  const u = addAnthropic(emptyUsage(), { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 1_000_000, server_tool_use: { web_search_requests: 3 } });
  // Sonnet: $2 in + $1 out + $0.10 cache read + $0.03 searches
  assert.equal(Number(costOf('claude-sonnet-5-5', u).toFixed(2)), 3.13);
  // Haiku: $0.10 + $0.05 + $0.01 + $0.03
  assert.equal(Number(costOf('claude-haiku-5-5', u).toFixed(2)), 0.19);
  assert.equal(costOf('gpt-5-mini', u), 0);
});
