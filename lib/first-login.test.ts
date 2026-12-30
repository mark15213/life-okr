import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { canImportPasscode, verifyImportedCode } from './first-login';

test('one explicit successful verification enables offline login and no further forwarding', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hustle-test-'));
  const oldFetch = global.fetch;
  process.env.HUSTLE_LOGIN_DIR = dir;
  process.env.DASHBOARD_AUTH_SECRET = 'unit-test';
  let calls = 0;
  try {
    global.fetch = async (url, opts) => {
      calls++;
      assert.equal(url, 'https://hustle-beta-i.vercel.app/api/auth/unlock');
      assert.equal(opts?.redirect, 'error');
      const { code } = JSON.parse(String(opts?.body));
      if (code !== 'example-only') return new Response(null, { status: 401 });
      return Response.json({ authenticated:true }, { headers: { 'Set-Cookie': 'life-okr-session=test; Secure' } });
    };
    assert.equal(await canImportPasscode(), true);
    assert.equal(await verifyImportedCode('example-only', false), false);
    assert.equal(calls, 0);
    assert.equal(await verifyImportedCode('wrong', true), false);
    assert.equal(await verifyImportedCode('example-only', true), true);
    assert.equal(await canImportPasscode(), false);
    assert.equal((await readFile(path.join(dir, 'verifier'), 'utf8')).includes('example-only'), false);
    assert.equal(await verifyImportedCode('wrong', true), false);
    assert.equal(await verifyImportedCode('example-only', false), true);
    assert.equal(calls, 2);
  } finally {
    global.fetch = oldFetch;
    delete process.env.HUSTLE_LOGIN_DIR;
    delete process.env.DASHBOARD_AUTH_SECRET;
    await rm(dir, { recursive:true, force:true });
  }
});
