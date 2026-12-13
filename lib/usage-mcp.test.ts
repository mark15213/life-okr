import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { discoverOAuthServerInfo, startAuthorization, exchangeAuthorization, refreshAuthorization } from '@modelcontextprotocol/sdk/client/auth.js';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { CLIENT, config, hash, invite, opaque, READ, WRITE, type Query } from './usage/common';
import { browserOwner, disconnect } from './usage/browser';
import { metadata, oauth } from './usage/oauth';
import { dayWindow, syncUsage } from './usage/records';
import { handleMcp } from './usage/server';

const origin = 'https://hustle.test';
const cfg = config(origin)!;
const url = cfg.resource;
const redirect = 'http://127.0.0.1:49152/callback';
const old = process.env.HUSTLE_MCP_ORIGIN;
const pg = new PGlite();
const db: Query = async (query, params) => (await pg.query<Record<string, unknown>>(query, params)).rows;
before(async () => {
  process.env.HUSTLE_MCP_ORIGIN = origin;
  const ddl = await readFile('scripts/usage-mcp.sql', 'utf8');
  await pg.exec(ddl);
  await pg.exec(ddl);
});
after(async () => {
  if (old === undefined) delete process.env.HUSTLE_MCP_ORIGIN;
  else process.env.HUSTLE_MCP_ORIGIN = old;
  await pg.close();
});

function send(action: string, data: Record<string, string>, query = '', from = origin) {
  return oauth(db, action, new Request(url + '/oauth/' + action + query, {
    method: 'POST', headers: { origin: from }, body: new URLSearchParams(data),
  }));
}
const token = (values: Record<string, string>) => send('token', {
  client_id: CLIENT, resource: url, ...values,
});
const refresh = (value: string) => token({ grant_type: 'refresh_token', refresh_token: value });

function request(token: string, name: string, params: object, from = origin) {
  return handleMcp(db, new Request(url, { method: 'POST',
    headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
      Origin: from, Authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name, params }),
  }));
}
async function call(bearer: string, name: string, args: object) {
  const r = await request(bearer, 'tools/call', { name, arguments: args });
  assert.equal(r.status, 200);
  const json = await r.json();
  return json.result ?? { isError: true, ...json.error };
}
function authorization(verifier: string) {
  return '?' + new URLSearchParams({ client_id: CLIENT, redirect_uri: redirect, resource: url,
    state: opaque(), code_challenge: hash(verifier), code_challenge_method: 'S256',
    response_type: 'code', scope: READ + ' ' + WRITE,
  }).toString();
}
async function connect(write = true, owner?: string) {
  const invitation = await invite(db, cfg, write, owner);
  const verifier = opaque();
  const query = authorization(verifier);
  const form = { invite: invitation.invite, write: write ? 'yes' : 'no' };
  const approved = await send('authorize', form, query);
  assert.equal(approved.status, 303);
  assert.equal((await send('authorize', form, query)).status, 403);
  const callback = new URL(approved.headers.get('location')!);
  assert.equal(callback.searchParams.get('state'), new URLSearchParams(query).get('state'));
  assert.equal(callback.searchParams.get('iss'), origin);
  const browser = approved.headers.get('set-cookie')!.split(';')[0].split('=')[1];
  assert.equal(await browserOwner(db, browser), null);
  const exchange = { code: callback.searchParams.get('code')!, redirect_uri: redirect,
    grant_type: 'authorization_code', code_verifier: verifier };
  assert.equal((await token({ ...exchange, code_verifier: opaque() })).status, 400);
  assert.equal((await token({ ...exchange, resource: origin + '/other' })).status, 400);
  assert.equal((await token({ ...exchange, redirect_uri: 'http://127.0.0.1:1111/callback' })).status, 400);
  const response = await token(exchange);
  assert.equal(response.status, 200);
  assert.equal((await token(exchange)).status, 400);
  const body = await response.json();
  assert.equal(body.scope, write ? READ + ' ' + WRITE : READ);
  assert.equal(await browserOwner(db, browser), invitation.owner);
  return { access: String(body.access_token), refresh: String(body.refresh_token),
    browser, owner: invitation.owner, id: invitation.id };
}

test('discovery and resource validation reject unsafe origins and ambient authority', async () => {
  assert.equal(config('http://hustle.test'), null);
  assert.equal(config(origin + '/other'), null);
  assert.equal((await metadata('resource').json()).resource, url);
  assert.equal((await metadata('issuer').json()).issuer, origin);
  assert.equal((await request(opaque(), 'tools/list', {}, 'https://other.test')).status, 403);
  const r = await request('', 'tools/list', {});
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate')!, /oauth-protected-resource\/api\/mcp/);
  const q = authorization(opaque());
  const get = (params: string) => oauth(db, 'authorize', new Request(url + '/oauth/authorize' + params));
  assert.equal((await get(q)).status, 200);
  for (const invalid of [q.replace('127.0.0.1', 'localhost.example'), q.replace('S256', 'plain'),
    q + '&state=again', q.replace('hustle-codex', 'other-client'), q.replace('hustle.test', 'else.test')]) {
    assert.equal((await get(invalid)).status, 400);
  }
  const { invite: key } = await invite(db, cfg, false);
  assert.equal((await send('authorize', { invite: key, write: 'yes' }, q)).status, 403);
  assert.equal((await send('authorize', { invite: key }, q, 'https://other.test')).status, 403);
  await db("UPDATE hustle_usage_grants SET invite_until=now()-interval '1 minute' WHERE invite_hash=$1", [hash(key)]);
  assert.equal((await send('authorize', { invite: key }, q)).status, 403);
});

test('Codex discovery and --oauth-resource can repeat only the expected authorization resource', async () => {
  const verifier = opaque();
  const params = new URLSearchParams(authorization(verifier));
  params.append('resource', url);
  const q = '?' + params;
  const get = (query: string) => oauth(db, 'authorize', new Request(url + '/oauth/authorize' + query));
  const page = await get(q);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /name="write"/);
  const { invite: key } = await invite(db, cfg, true);
  const form = { invite: key, write: 'yes' };
  params.delete('resource');
  for (const bad of ['?' + params, q + '&resource=', q + '&resource=https://other.test',
    '?resource=https://other.test&' + q.slice(1), q + '&client_id=' + CLIENT,
    q + '&state=' + params.get('state'), q + '&scope=' + READ]) {
    assert.equal((await get(bad)).status, 400);
    assert.equal((await send('authorize', form, bad)).status, 400);
  }
  const approved = await send('authorize', form, q);
  assert.equal(approved.status, 303);
  const code = new URL(approved.headers.get('location')!).searchParams.get('code')!;
  assert.equal((await token({ grant_type: 'authorization_code', code, code_verifier: verifier,
    redirect_uri: redirect })).status, 200);
});

const item = { date: dayWindow(1).end, tool: 'codex', source: 'account', total_tokens: 12345 };
const write = (access: string, ...entries: object[]) => call(access, 'usage_sync', { entries });
const read = async (access: string) => (await call(access, 'usage_summary', {})).structuredContent.entries;

test('real streamable HTTP tools isolate owners, scopes, and the legacy public table', async () => {
  const a = await connect(), b = await connect(), viewer = await connect(false, a.owner);
  const init = await request(a.access, 'initialize', { protocolVersion: '2025-11-25',
    capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });
  assert.equal((await init.json()).result.serverInfo.name, 'hustle-usage');
  const tools = await (await request(viewer.access, 'tools/list', {})).json();
  assert.deepEqual(tools.result.tools.map((t: { name: string }) => t.name), ['usage_summary']);
  assert.equal((await write(viewer.access, item)).isError, true);
  assert.equal((await write(a.access, item)).structuredContent.updated, 1);
  assert.equal((await write(a.access, item)).structuredContent.updated, 0);
  assert.deepEqual(await read(b.access), []);
  assert.equal((await read(viewer.access))[0].total_tokens, 12345);
  assert.equal((await write(b.access, { ...item, total_tokens: 99 })).structuredContent.updated, 1);
  assert.equal((await read(b.access))[0].total_tokens, 99);
  assert.equal((await read(a.access))[0].total_tokens, 12345);
  assert.equal((await call(b.access, 'usage_summary', { owner_id: a.owner })).isError, true);
  assert.equal((await write(b.access, { ...item, owner_id: a.owner })).isError, true);
  assert.equal((await request(a.browser, 'tools/list', {})).status, 401);
  assert.equal(await browserOwner(db, a.access), null);
  assert.equal((await db("SELECT to_regclass('token_usage') AS t", []))[0].t, null);
});

test('atomic validation, partial data protection and source priority', async () => {
  const { access } = await connect();
  const local = { ...item, tool: 'antigravity', source: 'local', total_tokens: 0 };
  for (const bad of [{ date: '2026-02-31' }, { date: dayWindow(31).start }, { date: '2099-12-12' },
    { tool: 'unknown' }, { total_tokens: -1 }, { total_tokens: 2.1 }, { total_tokens: '50' },
    { prompt: 'not allowed' }, { source: 'estimate' }]) {
    assert.equal((await write(access, local, { ...item, ...bad })).isError, true);
  }
  assert.equal((await write(access, item, item)).isError, true);
  assert.equal((await write(access, ...Array(61).fill(item))).isError, true);
  assert.deepEqual(await read(access), []);
  assert.equal((await write(access, local, { ...item, source: 'local' })).structuredContent.updated, 2);
  assert.equal((await write(access, { ...item, total_tokens: 500 })).structuredContent.updated, 1);
  assert.equal((await write(access, { ...item, total_tokens: 200 })).structuredContent.updated, 0);
  assert.equal((await write(access, { ...item, source: 'local' })).structuredContent.updated, 0);
  const rows = await read(access);
  assert.equal(rows[0].total_tokens, 0);
  assert.equal(rows[1].total_tokens, 500);
  assert.equal(rows[1].source, 'account');
});

test('rotation invalidates the previous token and reuse revokes the whole grant', async () => {
  const client = await connect();
  await db("UPDATE hustle_usage_grants SET access_until=now()-interval '1 second' WHERE id=$1", [client.id]);
  assert.equal((await request(client.access, 'tools/list', {})).status, 401);
  const rotated = await refresh(client.refresh);
  assert.equal(rotated.status, 200);
  const next = await rotated.json();
  assert.equal((await request(next.access_token, 'tools/list', {})).status, 200);
  assert.equal((await refresh(client.refresh)).status, 400);
  assert.equal((await request(next.access_token, 'tools/list', {})).status, 401);
  assert.equal(await browserOwner(db, client.browser), null);
  assert.equal((await refresh(next.refresh_token)).status, 400);
});

test('user disconnect and OAuth revocation close both web and MCP access', async () => {
  const a = await connect(), b = await connect();
  assert.equal(await disconnect(db, a.browser, 'https://other.test'), false);
  assert.equal(await browserOwner(db, a.browser), a.owner);
  assert.equal(await disconnect(db, a.browser, origin), true);
  assert.equal(await browserOwner(db, a.browser), null);
  assert.equal((await refresh(a.refresh)).status, 400);
  assert.equal((await request(a.access, 'tools/list', {})).status, 401);
  assert.equal((await request(b.access, 'tools/list', {})).status, 200);
  assert.equal((await send('revoke', { token: b.access, client_id: CLIENT })).status, 200);
  assert.equal(await browserOwner(db, b.browser), null);
  assert.equal((await refresh(b.refresh)).status, 400);
});

test('MCP SDK client discovers OAuth, signs in, refreshes, syncs and reads through HTTP handlers', async () => {
  // In-process fetch sink: exercise the real SDK on both sides, no production requests.
  const fetchFn: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const target = new URL(req.url);
    assert.equal(target.origin, origin);
    if (target.pathname === '/.well-known/oauth-protected-resource/api/mcp') return metadata('resource');
    if (target.pathname === '/.well-known/oauth-authorization-server') return metadata('issuer');
    if (target.pathname === '/api/mcp/oauth/token') return oauth(db, 'token', req);
    if (target.pathname === '/api/mcp') return handleMcp(db, req);
    return new Response(null, { status: 404 });
  };
  const discovery = await discoverOAuthServerInfo(url, { fetchFn });
  assert.equal(discovery.resourceMetadata?.resource, url);
  const settings = { metadata: discovery.authorizationServerMetadata, resource: url,
    clientInformation: { client_id: CLIENT }, fetchFn };
  assert.equal(settings.metadata?.issuer, origin);
  const { authorizationUrl, codeVerifier } = await startAuthorization(origin, {
    ...settings, scope: READ + ' ' + WRITE, redirectUrl: redirect, state: opaque(),
  });
  const issued = await invite(db, cfg, true);
  const approved = await send('authorize', { invite: issued.invite, write: 'yes' }, authorizationUrl.search);
  assert.equal(approved.status, 303);
  const code = new URL(approved.headers.get('location')!).searchParams.get('code')!;
  const first = await exchangeAuthorization(origin, {
    ...settings, authorizationCode: code, codeVerifier, redirectUri: redirect,
  });
  const second = await refreshAuthorization(origin, { ...settings, refreshToken: first.refresh_token! });
  const client = new Client({ name: 'usage-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    fetch: fetchFn, requestInit: { headers: { Authorization: 'Bearer ' + second.access_token } },
  });
  try {
    await client.connect(transport);
    assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), ['usage_summary', 'usage_sync']);
    const sync = await client.callTool({ name: 'usage_sync', arguments: { entries: [item] } });
    assert.equal(CallToolResultSchema.parse(sync).structuredContent?.updated, 1);
    const data = await client.callTool({ name: 'usage_summary', arguments: { days: 1 } });
    assert.equal((CallToolResultSchema.parse(data).structuredContent?.entries as typeof item[])[0].total_tokens, item.total_tokens);
  } finally {
    await client.close();
  }
});

test('bind the serialized batch as PostgreSQL text even with a JSON-aware driver', async () => {
  const { owner } = await connect();
  const checked: Query = async (sql, values) => {
    const { queryParams } = await pg.describeQuery(sql);
    assert.equal(queryParams[1].dataTypeID, 25, 'postgres.js would stringify JSONB input twice');
    return db(sql, values);
  };
  assert.equal((await syncUsage(checked, owner, [{ ...item, tool: 'codex', source: 'account' }]))?.updated, 1);
});

test('the signed-in dashboard overlays only its bound owner, across devices, without doubling legacy counts', async () => {
  const { dashboardFeed } = await import('./usage/dashboard-feed');
  const { createAuthSessionCookie, AUTH_COOKIE_NAME } = await import('./auth');
  const a = await connect(), b = await connect();
  await write(a.access, item, { ...item, tool: 'antigravity', source: 'local', total_tokens: 55 });
  await write(b.access, { ...item, total_tokens: 777777 });
  const date = item.date;
  const older = dayWindow(2).start;
  const updated_at = new Date();
  const legacy = [
    { date, tool: 'codex' as const, total_tokens: 99999, updated_at },
    { date, tool: 'claude_code' as const, total_tokens: 210, updated_at },
    { date: older, tool: 'codex' as const, total_tokens: 270, updated_at },
  ];
  const prev = process.env.HUSTLE_DASHBOARD_OWNER_ID;
  const secret = process.env.DASHBOARD_AUTH_SECRET;
  try {
    process.env.DASHBOARD_AUTH_SECRET = 'dashboard-test-only';
    const auth = createAuthSessionCookie()!;
    const request = (cookie: string) => new Request(origin + '/api/tokens?owner_id=' + b.owner,
      { headers: { Cookie: AUTH_COOKIE_NAME + '=' + cookie } });
    const unlocked = request(auth.value);
    delete process.env.HUSTLE_DASHBOARD_OWNER_ID;
    assert.deepEqual((await dashboardFeed(db, unlocked, 30, legacy, a.browser)).entries, legacy);
    process.env.HUSTLE_DASHBOARD_OWNER_ID = a.owner;
    for (const value of ['', 'forged']) {
      assert.deepEqual((await dashboardFeed(db, request(value), 30, legacy, a.browser)).entries, legacy);
    }
    const feed = await dashboardFeed(db, unlocked, 30, legacy, a.browser);
    assert.equal(feed.canDisconnect, true);
    assert.deepEqual(feed.entries.map(row => [row.date, row.tool, row.total_tokens]), [
      [date, 'antigravity', 55], [date, 'claude_code', 210], [date, 'codex', 12345], [older, 'codex', 270],
    ]);
    for (const browser of [undefined, b.browser]) {
      const other = await dashboardFeed(db, unlocked, 30, legacy, browser);
      assert.deepEqual(other.entries, feed.entries);
      assert.equal(other.canDisconnect, false);
    }
    assert.equal(legacy[0].total_tokens, 99999);
    assert.equal((await read(b.access))[0].total_tokens, 777777);
  } finally {
    if (prev === undefined) delete process.env.HUSTLE_DASHBOARD_OWNER_ID;
    else process.env.HUSTLE_DASHBOARD_OWNER_ID = prev;
    if (secret === undefined) delete process.env.DASHBOARD_AUTH_SECRET;
    else process.env.DASHBOARD_AUTH_SECRET = secret;
  }
});
