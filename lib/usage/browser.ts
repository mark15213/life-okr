import { config, hash, type Query } from './common';

export async function browserOwner(db: Query, browser: string | undefined) {
  const cfg = config();
  if (!cfg || !browser || !/^[A-Za-z0-9_-]{43}$/.test(browser)) return null;
  const [row] = await db(`SELECT owner_id FROM hustle_usage_grants
    WHERE browser_hash=$1 AND origin=$2 AND revoked_at IS NULL
      AND access_hash IS NOT NULL AND valid_until>now()`, [hash(browser), cfg.origin]);
  return row ? String(row.owner_id) : null;
}

export async function disconnect(db: Query, browser: string, origin: string | null) {
  const cfg = config();
  if (!cfg || origin !== cfg.origin) return false;
  await db(`UPDATE hustle_usage_grants SET revoked_at=now()
    WHERE browser_hash=$1 AND origin=$2 AND revoked_at IS NULL`, [hash(browser), cfg.origin]);
  return true;
}
