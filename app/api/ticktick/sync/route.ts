import { NextRequest, NextResponse } from 'next/server';
import { hasValidAuthSession } from '@/lib/auth';
import { taskErrorResponse } from '@/lib/tasks/http';
import { transaction } from '@/lib/tasks/query';
import { recomputeRecent } from '@/lib/tasks/stats';

export const dynamic = 'force-dynamic';

/** Two days: a pomodoro running across midnight belongs to the day it started on. */
const DEFAULT_DAYS = 2;
const MAX_DAYS = 7;

/**
 * Rebuild the recent days' totals from Hustle's own tables. Every write already does this for
 * the day it touches; clients still call here after one, and it is harmless to repeat.
 *
 * The `/api/ticktick` prefix is historical. Installed desktop and iOS builds call these paths,
 * so they keep their names although TickTick is no longer behind them.
 */
export async function POST(request: NextRequest) {
  if (!hasValidAuthSession(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let days = DEFAULT_DAYS;
  try {
    const body = await request.json();
    if (typeof body?.days === 'number' && Number.isFinite(body.days)) {
      days = Math.min(MAX_DAYS, Math.max(1, Math.floor(body.days)));
    }
  } catch {
    // No body is the normal case; the default window stands.
  }

  try {
    return NextResponse.json({ synced: await transaction((db) => recomputeRecent(db, days)) });
  } catch (error) {
    return taskErrorResponse(error);
  }
}
