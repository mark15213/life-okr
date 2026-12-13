import test from 'node:test';
import assert from 'node:assert/strict';
import { chartDays, usageStats, type TokenEntry } from './usage/dashboard';
import { GET } from '../app/usage/route';

test('AI Usage includes all tools, calendar windows, genuine zeroes, and days with no habit record', () => {
  const entries: TokenEntry[] = [
    { date: '2026-12-12', tool: 'codex', total_tokens: 10 },
    { date: '2026-12-12', tool: 'antigravity', total_tokens: 35 },
    { date: '2026-12-12', tool: 'claude_code', total_tokens: 55 },
    { date: '2026-12-06', tool: 'codex', total_tokens: 0 },
    { date: '2026-12-05', tool: 'codex', total_tokens: 200 },
    { date: '2026-11-12', tool: 'codex', total_tokens: 2000 },
  ];
  const stats = usageStats(entries, '2026-12-12');
  assert.equal(stats.current?.total, 100);
  assert.equal(stats.week, 50);
  assert.equal(stats.month, 100);
  assert.equal(usageStats(entries, '2026-12-13').current, undefined);
  assert.equal(usageStats([], '2026-12-13').week, undefined);
  assert.deepEqual(chartDays([], entries).map(r => r.total_tokens), [100, 0, 200, 2000]);
});

test('the previous personal page redirects to the dashboard without copying URL parameters', () => {
  const r = GET();
  assert.equal(r.status, 307);
  assert.equal(r.headers.get('location'), '/#ai-usage');
});
