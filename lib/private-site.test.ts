import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as session } from '../app/api/auth/session/route';
import { GET as tokens, POST as report } from '../app/api/tokens/route';
import { createAuthSessionCookie } from './auth';

const req = (headers: Record<string, string> = {}) =>
  new NextRequest('https://hustle.myhustle.hk/api/auth/session', { headers });

test('the proxy only accepts a valid, current session, while clients keep JSON', async () => {
  process.env.DASHBOARD_AUTH_SECRET = 'unit-test-only';
  const gate = { 'X-Hustle-Check': 'session' };
  const valid = { Cookie: 'life-okr-session=' + createAuthSessionCookie()!.value };
  const expired = { Cookie: 'life-okr-session=' + createAuthSessionCookie(0)!.value };
  for (const headers of [{}, expired, { Cookie: valid.Cookie + 'x' }]) {
    assert.equal((await session(req({ ...headers, ...gate }))).status, 401);
  }
  assert.equal((await session(req({ ...valid, ...gate }))).status, 204);
  assert.deepEqual(await (await session(req(valid))).json(), { authenticated: true });
  assert.deepEqual(await (await session(req())).json(), { authenticated: false });
  assert.match((await session(req())).headers.get('cache-control')!, /no-store/);
});

test('private token history rejects visitors and reporter access only authorizes POST', async () => {
  process.env.HUSTLE_PRIVATE = '1';
  process.env.TOKEN_REPORT_SECRET = 'test-token';
  assert.equal((await tokens(req())).status, 401);
  const headers = { Authorization: 'Bearer test-token' };
  assert.equal((await tokens(req(headers))).status, 401);
  assert.equal((await report(req())).status, 401);
  const result = await report(new NextRequest('https://hustle.myhustle.hk/api/tokens', {
    method: 'POST', headers, body: JSON.stringify({ entries: [] })
  }));
  assert.equal(result.status, 200);
});
