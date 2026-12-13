import { createHash, randomBytes, randomUUID } from 'node:crypto';

export type Query = (text: string, args: Array<string | number | boolean>) => Promise<Record<string, unknown>[]>;
export type Config = { origin: string; resource: string };
export const CLIENT = 'hustle-codex';
export const READ = 'usage:read';
export const WRITE = 'usage:write';
export const COOKIE = '__Host-hustle-usage';

export function config(value = process.env.HUSTLE_MCP_ORIGIN): Config | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== value) return null;
    return { origin: value, resource: value + '/api/mcp' };
  } catch { return null; }
}

export const opaque = () => randomBytes(32).toString('base64url');
export const hash = (value: string) => createHash('sha256').update(value).digest('base64url');

export async function invite(db: Query, cfg: Config, write: boolean, owner: string = randomUUID()) {
  const value = opaque();
  const id = randomUUID();
  await db(`INSERT INTO hustle_usage_grants (id, owner_id, origin, invite_hash, can_write)
    VALUES ($1, $2, $3, $4, $5)`, [id, owner, cfg.origin, hash(value), write]);
  return { owner, id, invite: value };
}

export function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function validOrigin(req: Request, cfg: Config) {
  const origin = req.headers.get('origin');
  return origin === null || origin === cfg.origin;
}
