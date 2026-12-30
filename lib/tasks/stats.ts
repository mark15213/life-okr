import { APP_TZ } from '../app-tz';
import {
  CATEGORIES,
  countCompletedTasksByCategory,
  sumFocusMinutesByCategory,
  type Category,
} from './aggregate';
import { getDateString, getDayRange, recentDays } from './day';
import type { Query } from './query';

export interface DayTotals {
  date: string;
  focusMinutes: number;
  tasksCompleted: number;
}

const LIST_CATEGORY = new Map<string, Category>(
  CATEGORIES.filter((c) => c !== 'uncategorized').map((c) => [c, c])
);

/** The first day Hustle's own tables hold in full. Earlier totals came from TickTick. */
export async function readCutover(db: Query): Promise<string | null> {
  const [row] = await db(`SELECT value->>'date' AS date FROM app_state WHERE key = 'tasks-cutover'`);
  return typeof row?.date === 'string' ? row.date : null;
}

export async function writeCutover(db: Query, date: string): Promise<void> {
  await db(
    `INSERT INTO app_state (key, value) VALUES ('tasks-cutover', jsonb_build_object('date', $1::text))
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [date]
  );
}

/**
 * Rebuild the stored totals of the given days from the tasks and focus sessions tables.
 *
 * Absolute, never incremental, so running it twice changes nothing. Days before the cutover
 * are left alone: their history is only in the totals themselves, and recomputing them from
 * tables that do not reach back that far would zero them.
 *
 * The totals still live in the `*_ticktick` columns, which hold years of history and which
 * installed clients read by name.
 */
export async function recomputeDays(
  db: Query,
  dates: Iterable<string>,
  now: Date = new Date(),
  timeZone: string = APP_TZ
): Promise<DayTotals[]> {
  const cutover = (await readCutover(db)) ?? getDateString(now, timeZone);
  const written: DayTotals[] = [];

  for (const date of [...new Set(dates)].filter((d) => d >= cutover).sort()) {
    const range = getDayRange(date, timeZone);
    const bounds = [new Date(range.startMs).toISOString(), new Date(range.endMs).toISOString()];

    const closed = await db(
      `SELECT list, closed_at FROM tasks
       WHERE status = 'completed' AND closed_at >= $1::timestamptz AND closed_at < $2::timestamptz`,
      bounds
    );
    const sessions = await db(
      `SELECT list, started_at, ended_at, paused_seconds FROM focus_sessions
       WHERE started_at >= $1::timestamptz AND started_at < $2::timestamptz`,
      bounds
    );

    const iso = (value: unknown) => new Date(value as string | Date).toISOString();
    const tasks = countCompletedTasksByCategory(
      closed.map((r) => ({ status: 2, completedTime: iso(r.closed_at), projectId: String(r.list) })),
      range,
      LIST_CATEGORY
    );
    const focus = sumFocusMinutesByCategory(
      sessions.map((r) => {
        const span = { startTime: iso(r.started_at), endTime: iso(r.ended_at) };
        return {
          ...span,
          pauseDuration: Number(r.paused_seconds),
          tasks: [{ ...span, projectName: r.list as string | null }],
        };
      }),
      range
    );

    await db(
      `INSERT INTO daily_records (date, focus_minutes_ticktick, tasks_completed_ticktick, ticktick_synced_at)
       VALUES ($1::text::date, $2::int, $3::int, NOW())
       ON CONFLICT (date) DO UPDATE SET
         focus_minutes_ticktick = EXCLUDED.focus_minutes_ticktick,
         tasks_completed_ticktick = EXCLUDED.tasks_completed_ticktick,
         ticktick_synced_at = NOW()`,
      [date, focus.total, tasks.total]
    );
    // Delete-then-insert: a category that drops back to zero must lose its row, or it would
    // keep being subtracted from the day's total on every render.
    await db(`DELETE FROM daily_category_stats WHERE date = $1::text::date`, [date]);
    for (const category of CATEGORIES) {
      if (!focus.byCategory[category] && !tasks.byCategory[category]) continue;
      await db(
        `INSERT INTO daily_category_stats (date, category, focus_minutes, tasks_completed)
         VALUES ($1::text::date, $2, $3::int, $4::int)`,
        [date, category, focus.byCategory[category], tasks.byCategory[category]]
      );
    }
    written.push({ date, focusMinutes: focus.total, tasksCompleted: tasks.total });
  }
  return written;
}

export function recomputeRecent(db: Query, count: number, now: Date = new Date()): Promise<DayTotals[]> {
  return recomputeDays(db, recentDays(count, now, APP_TZ).map((d) => d.date), now);
}
