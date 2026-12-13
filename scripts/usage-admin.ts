import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { config, invite, type Query } from '../lib/usage/common';

dotenv.config({ path: '.env.local', quiet: true });

async function main() {
  const cfg = config();
  if (!cfg || !process.env.POSTGRES_URL) throw new Error('configuration missing');
  const [action, arg, owner] = process.argv.slice(2);
  const id = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  const pool = postgres(process.env.POSTGRES_URL, { max: 1,
    ssl: process.env.NODE_ENV === 'production' ? 'require' : false });
  const db: Query = async (text, args) => pool.unsafe(text, args);
  try {
    if (action === 'init') {
      await pool.unsafe(await readFile('scripts/usage-mcp.sql', 'utf8')).simple();
      console.log('Private usage schema ready.');
    } else if (action === 'invite' && ['read', 'sync'].includes(arg) && (!owner || id.test(owner))) {
      if (!process.stdout.isTTY) throw new Error('use a private interactive terminal');
      const issued = await invite(db, cfg, arg === 'sync', owner);
      console.log('Owner', issued.owner, '\nGrant', issued.id, '\nOne-time invite (15 min)', issued.invite);
    } else if (action === 'revoke' && id.test(arg)) {
      const rows = await db(`UPDATE hustle_usage_grants SET revoked_at=now()
        WHERE id=$1 AND origin=$2 AND revoked_at IS NULL RETURNING id`, [arg, cfg.origin]);
      console.log(rows.length ? 'Revoked.' : 'No active grant found.');
    } else {
      throw new Error('usage-admin init | invite read|sync [existing-owner-uuid] | revoke grant-uuid');
    }
  } finally { await pool.end(); }
}
main().catch(error => {
  console.error(error instanceof postgres.PostgresError ? 'Database operation failed' : error.message);
  process.exitCode = 1;
});
