import { CLIENT, COOKIE, READ, WRITE, config, failure, hash, opaque, validOrigin, type Config, type Query } from './common';
import { consent } from './consent';

const noCache = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };
const bad = () => failure(400, 'invalid_request');
const expired = () => failure(400, 'invalid_grant');
const unique = (params: URLSearchParams) => new Set(params.keys()).size === params.size;
const secret = /^[A-Za-z0-9_-]{43}$/;

// Codex can send both the discovered resource and its configured oauth_resource.
// Only collapse exact matches for this service. All other fields remain singletons.
function validAuthorizationParams(params: URLSearchParams, cfg: Config) {
  const resources = params.getAll('resource');
  if (!resources.length || resources.some(value => value !== cfg.resource)) return false;
  const rest = new URLSearchParams(params);
  rest.delete('resource');
  return unique(rest);
}

export function metadata(kind: 'resource' | 'issuer') {
  const cfg = config();
  if (!cfg) return failure(404, 'disabled');
  const common = { scopes_supported: [READ, WRITE] };
  if (kind === 'resource') return Response.json({
    ...common, resource: cfg.resource, authorization_servers: [cfg.origin],
    bearer_methods_supported: ['header'],
  });
  return Response.json({
    ...common, issuer: cfg.origin,
    authorization_endpoint: cfg.resource + '/oauth/authorize',
    token_endpoint: cfg.resource + '/oauth/token',
    revocation_endpoint: cfg.resource + '/oauth/revoke',
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    authorization_response_iss_parameter_supported: true,
  });
}

async function form(req: Request) {
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') return null;
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = '', size = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > 8192) { await reader.cancel(); return null; }
    text += decoder.decode(part.value, { stream: true });
  }
  const fields = new URLSearchParams(text + decoder.decode());
  return unique(fields) ? fields : null;
}

// One pre-registered public native client. Never construct an issuer from Host.
function callback(value: string) {
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/callback$/.exec(value);
  return match && Number(match[1]) > 0 && Number(match[1]) <= 65535;
}

async function authorize(db: Query, cfg: Config, req: Request) {
  const p = new URL(req.url).searchParams;
  const uri = p.get('redirect_uri') ?? '';
  const challenge = p.get('code_challenge') ?? '';
  const state = p.get('state');
  if (!validAuthorizationParams(p, cfg) || !callback(uri) || p.get('client_id') !== CLIENT ||
      p.get('response_type') !== 'code' || p.get('code_challenge_method') !== 'S256' ||
      !secret.test(challenge) || !state || state.length > 1024) return bad();
  const requested = (p.get('scope') ?? READ).split(' ');
  if (!requested.includes(READ) || requested.some(s => ![READ, WRITE].includes(s))) return failure(400, 'invalid_scope');
  if (req.method === 'GET') return consent(requested);
  if (req.headers.get('origin') !== cfg.origin) return failure(403, 'invalid_origin');
  const input = await form(req);
  const invite = input?.get('invite')?.trim() ?? '';
  const write = requested.includes(WRITE) && input?.get('write') === 'yes';
  if (!secret.test(invite)) return bad();

  const code = opaque(), browser = opaque();
  const grants = await db(`UPDATE hustle_usage_grants SET
      invite_hash=NULL, code_hash=$1, code_until=now()+interval '90 seconds',
      challenge=$2, redirect_uri=$3, can_write=$4, browser_hash=$5,
      valid_until=now()+interval '30 days'
    WHERE invite_hash=$6 AND origin=$7 AND invite_until>now() AND revoked_at IS NULL
      AND (can_write OR NOT $4::boolean)
    RETURNING id`, [hash(code), challenge, uri, write, hash(browser), hash(invite), cfg.origin]);
  if (!grants.length) return failure(403, 'invalid_invite_or_permission');
  const target = new URL(uri);
  target.searchParams.set('code', code);
  target.searchParams.set('state', state);
  target.searchParams.set('iss', cfg.origin);
  const headers = new Headers({ ...noCache, Location: target.href, 'Referrer-Policy': 'no-referrer' });
  headers.set('Set-Cookie', `${COOKIE}=${browser}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`);
  return new Response(null, { status: 303, headers });
}

async function exchange(db: Query, cfg: Config, form: URLSearchParams) {
  const grant = form.get('grant_type');
  const access = opaque(), refresh = opaque();
  const params = [hash(access), hash(refresh), cfg.origin];
  let rows;
  if (grant === 'authorization_code') {
    const code = form.get('code') ?? '';
    const verifier = form.get('code_verifier') ?? '';
    const uri = form.get('redirect_uri') ?? '';
    if (!secret.test(code) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !callback(uri)) return expired();
    rows = await db(`UPDATE hustle_usage_grants SET
        code_hash=NULL, challenge=NULL, redirect_uri=NULL, access_hash=$1,
        refresh_hash=$2, access_until=now()+interval '15 minutes'
      WHERE origin=$3 AND code_hash=$4 AND challenge=$5 AND redirect_uri=$6
        AND code_until>now() AND revoked_at IS NULL
      RETURNING can_write`, [...params, hash(code), hash(verifier), uri]);
  } else if (grant === 'refresh_token') {
    const previous = form.get('refresh_token') ?? '';
    if (!secret.test(previous)) return expired();
    const digest = hash(previous);
    // Consume each refresh token and save its digest together in one statement.
    rows = await db(`WITH rotated AS (
      UPDATE hustle_usage_grants SET access_hash=$1, refresh_hash=$2, access_until=now()+interval '15 minutes'
      WHERE origin=$3 AND refresh_hash=$4 AND valid_until>now() AND revoked_at IS NULL
      RETURNING id, can_write
    ), spent AS (
      INSERT INTO hustle_spent_refresh (digest, grant_id) SELECT $4, id FROM rotated
    ) SELECT * FROM rotated`, [...params, digest]);
    if (!rows.length) {
      await db(`UPDATE hustle_usage_grants SET revoked_at=now()
        WHERE origin=$1 AND id=(SELECT grant_id FROM hustle_spent_refresh WHERE digest=$2)
        AND revoked_at IS NULL`, [cfg.origin, digest]);
    }
  } else return failure(400, 'unsupported_grant_type');
  if (!rows.length) return expired();
  const scope = rows[0].can_write ? READ + ' ' + WRITE : READ;
  return Response.json({ token_type: 'Bearer', access_token: access, refresh_token: refresh, expires_in: 900, scope },
    { headers: noCache });
}

export async function oauth(db: Query, action: string, req: Request) {
  const cfg = config();
  if (!cfg) return failure(404, 'disabled');
  if (!validOrigin(req, cfg)) return failure(403, 'invalid_origin');
  if (action === 'authorize') return authorize(db, cfg, req);
  if (req.method !== 'POST') return failure(405, 'method_not_allowed');
  const p = await form(req);
  if (!p || p.get('client_id') !== CLIENT || (p.has('resource') && p.get('resource') !== cfg.resource)) return bad();
  if (action === 'token') return exchange(db, cfg, p);
  if (action === 'revoke') {
    const token = p.get('token') ?? '';
    if (!token) return bad();
    await db(`UPDATE hustle_usage_grants SET revoked_at=now()
      WHERE origin=$1 AND (access_hash=$2 OR refresh_hash=$2) AND revoked_at IS NULL`, [cfg.origin, hash(token)]);
    return new Response(null, { headers: noCache });
  }
  return failure(404, 'not_found');
}
