import { APP_TZ } from '../app-tz';
import { getDateString } from './day';
import { newTaskId } from './ids';
import type { TaskListKey } from './lists';
import type { Query } from './query';
import {
  reconcile,
  type BridgeCommand,
  type Reminder,
  type ReminderState,
  type StoredTask,
} from './reconcile';
import { recomputeDays } from './stats';
import { normalizeTitle, type Task, type TaskStatus } from './tasks';

export type TaskOutcome = 'complete' | 'wont-do';

export class TaskNotFoundError extends Error {
  constructor(id: string) {
    super(`Task ${id} is not open (already done, or deleted).`);
    this.name = 'TaskNotFoundError';
  }
}

function toStoredTask(row: Record<string, unknown>): StoredTask {
  return {
    id: String(row.id),
    title: String(row.title),
    notes: String(row.notes),
    list: row.list as TaskListKey,
    priority: Number(row.priority),
    due: (row.due as string | null) ?? null,
    status: row.status as TaskStatus,
    closedAt: row.closed_at ? new Date(row.closed_at as string | Date) : null,
    reminderId: (row.reminder_id as string | null) ?? null,
    synced: (row.synced as ReminderState | null) ?? null,
  };
}

export async function listOpenTasks(db: Query): Promise<Task[]> {
  return (await db(`SELECT * FROM tasks WHERE status = 'open'`)).map(toStoredTask);
}

/** Captured from Hustle: top priority and due today, all day, so the phone is not pinged at once. */
export async function createTask(db: Query, title: string, list: TaskListKey, now: Date): Promise<Task> {
  const [row] = await db(
    `INSERT INTO tasks (id, title, list, priority, due) VALUES ($1, $2, $3, 5, $4) RETURNING *`,
    [newTaskId(), normalizeTitle(title), list, getDateString(now, APP_TZ)]
  );
  return toStoredTask(row);
}

export async function closeTask(db: Query, id: string, outcome: TaskOutcome, now: Date): Promise<Task> {
  const [row] = await db(
    `UPDATE tasks SET status = $2, closed_at = $3::timestamptz, updated_at = NOW()
     WHERE id = $1 AND status = 'open' RETURNING *`,
    [id, outcome === 'complete' ? 'completed' : 'wont_do', now.toISOString()]
  );
  if (!row) throw new TaskNotFoundError(id);
  await recomputeDays(db, [getDateString(now, APP_TZ)], now);
  return toStoredTask(row);
}

export interface FocusInput {
  sessionId: string;
  taskId: string;
  fallbackTitle: string;
  startedAt: Date;
  endedAt: Date;
  pausedSeconds: number;
}

/** Idempotent on the session id. The category comes from the stored task, not the client. */
export async function saveFocusSession(db: Query, input: FocusInput, now: Date): Promise<void> {
  const [task] = await db(`SELECT title, list FROM tasks WHERE id = $1`, [input.taskId]);
  await db(
    `INSERT INTO focus_sessions (id, task_id, title, list, started_at, ended_at, paused_seconds)
     VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7::int)
     ON CONFLICT (id) DO UPDATE SET
       task_id = EXCLUDED.task_id, title = EXCLUDED.title, list = EXCLUDED.list,
       started_at = EXCLUDED.started_at, ended_at = EXCLUDED.ended_at,
       paused_seconds = EXCLUDED.paused_seconds`,
    [
      input.sessionId,
      input.taskId,
      (task?.title as string | undefined) ?? input.fallbackTitle,
      (task?.list as string | undefined) ?? null,
      input.startedAt.toISOString(),
      input.endedAt.toISOString(),
      Math.round(input.pausedSeconds),
    ]
  );
  await recomputeDays(db, [getDateString(input.startedAt, APP_TZ)], now);
}

export interface RemindersStatus {
  lastSyncAt: string | null;
  warnings: string[];
}

interface RemindersMeta extends RemindersStatus {
  since: string;
}

async function readRemindersMeta(db: Query): Promise<RemindersMeta | null> {
  const [row] = await db(`SELECT value FROM app_state WHERE key = 'reminders-sync'`);
  return (row?.value as RemindersMeta | undefined) ?? null;
}

export async function readRemindersStatus(db: Query): Promise<RemindersStatus | null> {
  const meta = await readRemindersMeta(db);
  return meta && { lastSyncAt: meta.lastSyncAt, warnings: meta.warnings };
}

export interface SyncOutcome {
  commands: BridgeCommand[];
  changed: number;
  warnings: string[];
}

/** One round with the Mac bridge. Must run inside a transaction. */
export async function syncReminders(
  db: Query,
  snapshot: { reminders: Reminder[]; lists: TaskListKey[] },
  now: Date
): Promise<SyncOutcome> {
  await db(`SELECT pg_advisory_xact_lock(hashtext('hustle-reminders-sync'))`);

  const meta = await readRemindersMeta(db);
  const since = meta?.since ?? now.toISOString();

  const { reminders, lists } = snapshot;
  // Cast through text: a parameter typed jsonb would be JSON-encoded a second time.
  const rows = await db(
    `SELECT * FROM tasks
     WHERE status = 'open'
        OR reminder_id IN (SELECT jsonb_array_elements_text($1::text::jsonb))
        OR id IN (SELECT jsonb_array_elements_text($2::text::jsonb))
     ORDER BY created_at, id
     FOR UPDATE`,
    [
      JSON.stringify(reminders.map((r) => r.id)),
      JSON.stringify(reminders.flatMap((r) => (r.taskId ? [r.taskId] : []))),
    ]
  );

  const result = reconcile({
    tasks: rows.map(toStoredTask),
    reminders,
    lists,
    since: new Date(since),
    now,
    newId: newTaskId,
  });

  for (const task of result.changed) {
    await db(
      `INSERT INTO tasks (id, title, notes, list, priority, due, status, closed_at, reminder_id, synced)
       VALUES ($1, $2, $3, $4, $5::int, $6, $7, $8::timestamptz, $9, $10::text::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title, list = EXCLUDED.list, priority = EXCLUDED.priority,
         due = EXCLUDED.due, status = EXCLUDED.status, closed_at = EXCLUDED.closed_at,
         reminder_id = EXCLUDED.reminder_id, synced = EXCLUDED.synced, updated_at = NOW()`,
      [
        task.id, task.title, task.notes, task.list, task.priority, task.due, task.status,
        task.closedAt?.toISOString() ?? null, task.reminderId,
        task.synced ? JSON.stringify(task.synced) : null,
      ]
    );
  }

  await recomputeDays(db, result.affected.map((at) => getDateString(at, APP_TZ)), now);

  const next: RemindersMeta = { since, lastSyncAt: now.toISOString(), warnings: result.warnings };
  await db(
    `INSERT INTO app_state (key, value) VALUES ('reminders-sync', $1::text::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(next)]
  );

  return { commands: result.commands, changed: result.changed.length, warnings: result.warnings };
}
