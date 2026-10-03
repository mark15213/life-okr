import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type postgres from 'postgres';
import { NextRequest } from 'next/server';
import { createAuthSessionCookie } from './auth';

// Unauthorized requests must stop before any database query.
const runtime = globalThis as unknown as { postgresInstance: postgres.Sql | undefined };
const original = runtime.postgresInstance;
let queries = 0;
runtime.postgresInstance = (() => {
  queries++;
  throw new Error('Database must not be reached');
}) as unknown as postgres.Sql;
after(() => { runtime.postgresInstance = original; });

const routes = Promise.all([
  import('../app/api/records/route'),
  import('../app/api/records/today/route'),
  import('../app/api/records/categories/route'),
  import('../app/api/tokens/route'),
  import('../app/api/vault/route'),
]);

test('private reads reject anonymous and forged sessions before querying', async () => {
  const handlers = await routes;
  const credentials: Record<string, string>[] = [
    {},
    { Authorization: 'Bearer unrelated-token' },
    { Cookie: 'life-okr-session=forged' },
  ];
  for (const route of handlers) {
    for (const headers of credentials) {
      const response = await route.GET(new NextRequest('http://localhost/api/private', { headers }));
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: 'Unauthorized' });
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  }
  assert.equal(queries, 0);
});

test('valid dashboard session passes authorization', async () => {
  const previous = process.env.DASHBOARD_AUTH_SECRET;
  process.env.DASHBOARD_AUTH_SECRET = 'local-private-read-test';
  try {
    const session = createAuthSessionCookie();
    assert.ok(session);
    const [records] = await routes;
    const response = await records.GET(new NextRequest('http://localhost/api/records?days=invalid', {
      headers: { Cookie: `life-okr-session=${session.value}` },
    }));
    assert.equal(response.status, 400);
    assert.equal(queries, 0);
  } finally {
    if (previous === undefined) delete process.env.DASHBOARD_AUTH_SECRET;
    else process.env.DASHBOARD_AUTH_SECRET = previous;
  }
});
