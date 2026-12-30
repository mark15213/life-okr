import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type postgres from 'postgres';
import { NextRequest } from 'next/server';
import { createAuthSessionCookie } from './auth';

// Visitors can read the dashboard; only unlocked sessions can change it.
// A fake database records every query so we can check writes never reach it.
const runtime = globalThis as unknown as { postgresInstance: postgres.Sql | undefined };
const original = runtime.postgresInstance;
let queries = 0;
const vaultRow = { id: 1, item_name: 'New headphones', cost: 300, created_at: '2026-10-01T00:00:00Z' };
runtime.postgresInstance = ((sql: TemplateStringsArray) => {
  queries++;
  return Promise.resolve(sql.join('').includes('vault_purchases') ? [vaultRow] : []);
}) as unknown as postgres.Sql;
after(() => { runtime.postgresInstance = original; });

const SECRET = 'local-read-only-test';
function unlockedCookie() {
  const previous = process.env.DASHBOARD_AUTH_SECRET;
  process.env.DASHBOARD_AUTH_SECRET = SECRET;
  const session = createAuthSessionCookie();
  if (previous === undefined) delete process.env.DASHBOARD_AUTH_SECRET;
  else process.env.DASHBOARD_AUTH_SECRET = previous;
  assert.ok(session);
  return `life-okr-session=${session.value}`;
}

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

test('anonymous and forged sessions cannot write', async () => {
  const [vault, task, cigarette, exercise, focus, backfill, tokens] = await Promise.all([
    import('../app/api/vault/route'),
    import('../app/api/records/task/route'),
    import('../app/api/records/cigarette/route'),
    import('../app/api/records/exercise/route'),
    import('../app/api/records/focus/route'),
    import('../app/api/records/backfill/route'),
    import('../app/api/tokens/route'),
  ]);
  const writes = [vault.POST, task.POST, cigarette.POST, exercise.POST, focus.POST, backfill.POST, tokens.POST];
  const invalid: Record<string, string>[] = [{}, { Cookie: 'life-okr-session=forged' }, { Authorization: 'Bearer unrelated' }];
  for (const headers of invalid) {
    const before = queries;
    for (const write of writes) {
      const res = await write(new NextRequest('http://localhost/api/write', json({ item_name: 'x', cost: 1 }, headers)));
      assert.equal(res.status, 401);
    }
    const del = await vault.DELETE(new NextRequest('http://localhost/api/vault?id=1', { method: 'DELETE', headers }));
    assert.equal(del.status, 401);
    assert.equal(queries, before, 'a rejected write must not touch the database');
  }
});

test('visitors can read the vault but not what was bought', async () => {
  const vault = await import('../app/api/vault/route');
  const res = await vault.GET(new NextRequest('http://localhost/api/vault'));
  assert.equal(res.status, 200);
  const { purchases } = await res.json();
  assert.equal(purchases.length, 1);
  assert.equal(purchases[0].cost, 300);
  assert.equal(purchases[0].item_name, '');
});

test('unlocked sessions see item names', async () => {
  const vault = await import('../app/api/vault/route');
  process.env.DASHBOARD_AUTH_SECRET = SECRET;
  try {
    const res = await vault.GET(new NextRequest('http://localhost/api/vault', { headers: { Cookie: unlockedCookie() } }));
    const { purchases } = await res.json();
    assert.equal(purchases[0].item_name, 'New headphones');
  } finally {
    delete process.env.DASHBOARD_AUTH_SECRET;
  }
});

test('public mode permits reading records and token usage', async (t) => {
  const previous = process.env.HUSTLE_PRIVATE;
  process.env.HUSTLE_PRIVATE = '0';
  t.after(() => {
    if (previous === undefined) delete process.env.HUSTLE_PRIVATE;
    else process.env.HUSTLE_PRIVATE = previous;
  });
  const [records, categories, tokens] = await Promise.all([
    import('../app/api/records/route'),
    import('../app/api/records/categories/route'),
    import('../app/api/tokens/route'),
  ]);
  for (const res of [
    await records.GET(new NextRequest('http://localhost/api/records?days=7')),
    await categories.GET(new NextRequest('http://localhost/api/records/categories?days=7')),
    await tokens.GET(new NextRequest('http://localhost/api/tokens?days=7')),
  ]) {
    assert.equal(res.status, 200);
  }
});
