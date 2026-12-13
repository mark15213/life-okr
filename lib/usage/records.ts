import { z } from 'zod';
import { APP_TZ } from '../app-tz';
import type { Query } from './common';

export const entry = z.strictObject({
  date: z.iso.date(),
  tool: z.enum(['codex', 'antigravity']),
  source: z.enum(['account', 'local']),
  total_tokens: z.number().int().nonnegative().max(1_000_000_000_000),
});
type Entry = z.infer<typeof entry>;

export const syncSchema = z.strictObject({ entries: z.array(entry).min(1).max(60) });
export const readSchema = z.strictObject({ days: z.number().int().min(1).max(365).default(7) });

export function dayWindow(days: number) {
  const end = new Date().toLocaleDateString('en-CA', { timeZone: APP_TZ });
  const start = new Date(end + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { start: start.toISOString().slice(0, 10), end };
}

export async function readUsage(db: Query, owner: string, days: number) {
  const { start, end } = dayWindow(days);
  const rows = await db(`SELECT to_char(day, 'YYYY-MM-DD') AS date, tool, source, total_tokens, updated_at
    FROM hustle_private_usage WHERE owner_id=$1 AND day BETWEEN $2 AND $3
    ORDER BY day DESC, tool`, [owner, start, end]);
  return { start, end, entries: rows.map(row => ({
    date: String(row.date), tool: String(row.tool), source: String(row.source),
    total_tokens: Number(row.total_tokens), updated_at: new Date(String(row.updated_at)).toISOString(),
  })) };
}

export async function syncUsage(db: Query, owner: string, entries: Entry[]) {
  const { start, end } = dayWindow(30);
  const seen = new Set<string>();
  for (const item of entries) {
    const key = item.date + item.tool;
    if (seen.has(key) || item.date < start || item.date > end) return null;
    seen.add(key);
  }
  // Bind the JSON string as text so postgres.js does not encode it a second time.
  // One statement for the entire batch. Partial local scans cannot erase a
  // complete report. An account report supersedes a local subtotal. Both are client claims.
  const rows = await db(`INSERT INTO hustle_private_usage AS old (owner_id, day, tool, source, total_tokens)
    SELECT $1, x.date, x.tool, x.source, x.total_tokens
    FROM jsonb_to_recordset($2::text::jsonb) AS x(date date, tool text, source text, total_tokens bigint)
    ORDER BY x.date, x.tool
    ON CONFLICT (owner_id, day, tool) DO UPDATE
      SET total_tokens=excluded.total_tokens, source=excluded.source, updated_at=now()
      WHERE (old.source='local' AND excluded.source='account')
         OR (old.source=excluded.source AND old.total_tokens < excluded.total_tokens)
    RETURNING tool`, [owner, JSON.stringify(entries)]);
  return { updated: rows.length, unchanged_or_protected: entries.length - rows.length };
}
