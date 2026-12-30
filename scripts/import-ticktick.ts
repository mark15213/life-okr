import path from 'node:path';
import dotenv from 'dotenv';

// Before lib/db is imported: it opens its client from POSTGRES_URL at module load.
dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true });

/**
 * One-time move off TickTick: copies the open tasks, plus today's completions and focus
 * sessions so today's totals survive the switch, then marks today as the first day Hustle
 * keeps itself. TickTick is only read. Shows the plan; writes with --apply.
 */
async function main() {
  const apply = process.argv.includes('--apply');
  const { APP_TZ } = await import('../lib/app-tz');
  const { getDateString, getDayRange } = await import('../lib/tasks/day');
  const { query, transaction } = await import('../lib/tasks/query');
  const { readCutover, recomputeDays, writeCutover } = await import('../lib/tasks/stats');
  const { normalizeDue, normalizeTitle } = await import('../lib/tasks/tasks');
  const { fetchCompletedTasks, fetchPomodoroTimeline, fetchSnapshot } = await import('../lib/ticktick/client');
  const { resolveTickTickCookie } = await import('../lib/ticktick/session');
  type Raw = import('../lib/ticktick/client').RawTickTickTask;
  type Session = import('../lib/tasks/aggregate').FocusRecord & { id?: string };

  const now = new Date();
  const today = getDateString(now, APP_TZ);
  const range = getDayRange(today, APP_TZ);
  const cookie = await resolveTickTickCookie();
  const wall = (ms: number) => new Date(ms).toLocaleString('sv-SE', { timeZone: APP_TZ });

  const [snapshot, completed, timeline] = await Promise.all([
    fetchSnapshot(cookie),
    fetchCompletedTasks(cookie, wall(range.startMs), wall(range.endMs - 1), 200) as Promise<Raw[]>,
    fetchPomodoroTimeline(cookie, now.getTime()) as Promise<Session[]>,
  ]);

  const listOf = (projectId?: string | null) => snapshot.listKeyByProjectId.get(projectId ?? '') ?? 'inbox';
  const dueOf = (task: Raw) => {
    const ms = Date.parse(task.dueDate ?? '');
    if (!Number.isFinite(ms)) return null;
    // All-day tasks carry an exclusive end boundary, hence the millisecond. Times already past
    // are only when the task was captured, and would all ring at once on the phone.
    if (task.isAllDay || ms < now.getTime()) return getDateString(new Date(task.isAllDay ? ms - 1 : ms), APP_TZ);
    return normalizeDue(new Date(ms).toISOString());
  };
  const inToday = (raw?: string | null) => {
    const ms = Date.parse(raw ?? '');
    return ms >= range.startMs && ms < range.endMs;
  };

  const open = snapshot.openTasks;
  const done = completed.filter((t) => t.status === 2 && inToday(t.completedTime));
  const sessions = timeline.filter((p) => p.id && inToday(p.startTime) && Number.isFinite(Date.parse(p.endTime)));
  const repeating = open.filter((t) => t.repeatFlag);

  const [stored] = await query(
    `SELECT focus_minutes_ticktick AS focus, tasks_completed_ticktick AS tasks FROM daily_records WHERE date = $1::text::date`,
    [today]
  );
  console.log(`Open tasks: ${open.length}. Today: ${done.length} completed, ${sessions.length} focus sessions.`);
  for (const task of open) console.log(`  [${listOf(task.projectId)}] ${normalizeTitle(task.title)}${dueOf(task) ? ` (${dueOf(task)})` : ''}`);
  if (repeating.length) {
    console.log(`⚠️  Repeats are not carried over; set them again in Reminders: ${repeating.map((t) => normalizeTitle(t.title)).join(', ')}`);
  }
  console.log(`Stored for ${today}: focus=${stored?.focus ?? 0}m, tasks=${stored?.tasks ?? 0}`);

  if (!apply) {
    console.log('Nothing written. Run again with --apply to import.');
    return;
  }
  const previous = await readCutover(query);
  if (previous) throw new Error(`already imported on ${previous}`);

  const [total] = await transaction(async (db) => {
    for (const task of [...open, ...done]) {
      const closed = task.status === 2;
      await db(
        `INSERT INTO tasks (id, title, notes, list, priority, due, status, closed_at)
         VALUES ($1, $2, $3, $4, $5::int, $6, $7, $8::timestamptz) ON CONFLICT (id) DO NOTHING`,
        [
          task.id, normalizeTitle(task.title), task.content ?? '', listOf(task.projectId),
          [1, 3, 5].includes(task.priority ?? 0) ? task.priority! : 0, dueOf(task),
          closed ? 'completed' : 'open', closed ? new Date(task.completedTime!).toISOString() : null,
        ]
      );
    }
    for (const session of sessions) {
      const task = session.tasks?.[0];
      await db(
        `INSERT INTO focus_sessions (id, task_id, title, list, started_at, ended_at, paused_seconds)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7::int) ON CONFLICT (id) DO NOTHING`,
        [
          session.id!, task?.taskId ?? null, task?.title ?? '', (task?.projectName ?? '').trim().toLowerCase() || null,
          new Date(session.startTime).toISOString(), new Date(session.endTime).toISOString(),
          Math.round(session.pauseDuration ?? 0),
        ]
      );
    }
    await writeCutover(db, today);
    return recomputeDays(db, [today], now);
  });
  console.log(`✅ Imported. ${today} is now focus=${total.focusMinutes}m, tasks=${total.tasksCompleted}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('❌ Import failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
