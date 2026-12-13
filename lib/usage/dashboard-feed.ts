import { hasValidAuthSession } from '../auth';
import type { TokenUsageRow } from '../db';
import { browserOwner } from './browser';
import { config, type Query } from './common';
import { overlayUsage } from './dashboard';
import { readUsage } from './records';

// The dashboard has one owner across devices. Neither the caller nor the last
// person who completed OAuth can select whose records appear on this dashboard.
export async function dashboardFeed(db: Query, request: Request, days: number,
  legacy: TokenUsageRow[], browser: string | undefined) {
  const owner = process.env.HUSTLE_DASHBOARD_OWNER_ID;
  if (!hasValidAuthSession(request) || !owner || !config()) {
    return { entries: legacy, canDisconnect: false };
  }
  const [synced, connectedOwner] = await Promise.all([
    readUsage(db, owner, days),
    browserOwner(db, browser),
  ]);
  const entries = overlayUsage(legacy, synced.entries.map(row => ({
    date: row.date,
    tool: row.tool as TokenUsageRow['tool'],
    source: row.source as TokenUsageRow['source'],
    total_tokens: row.total_tokens,
    updated_at: new Date(row.updated_at),
  })));
  return { entries, canDisconnect: connectedOwner === owner };
}
