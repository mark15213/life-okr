import { timingSafeEqual } from 'node:crypto';
import { isTaskListKey, type TaskListKey } from './lists';
import { priorityFromReminder, priorityToReminder, type BridgeCommand, type Reminder } from './reconcile';

/** The wire format between the Mac bridge (mac/reminders-bridge) and /api/reminders/sync. */

const MAX_REMINDERS = 5000;

export function bridgeAuthorized(header: string | null, secret = process.env.REMINDERS_SYNC_SECRET): boolean {
  if (!secret || !header?.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type Parsed = { ok: true; reminders: Reminder[]; lists: TaskListKey[] } | { ok: false; error: string };

/**
 * Rejects the whole snapshot on any malformed entry. A reminder silently dropped here would
 * look deleted to the merge.
 */
export function parseSnapshot(raw: unknown): Parsed {
  const body = raw as { lists?: unknown; reminders?: unknown } | null;
  if (!Array.isArray(body?.lists) || !body.lists.every(isTaskListKey)) {
    return { ok: false, error: 'lists must be an array of known list keys' };
  }
  if (!Array.isArray(body.reminders) || body.reminders.length > MAX_REMINDERS) {
    return { ok: false, error: `reminders must be an array of at most ${MAX_REMINDERS}` };
  }

  const reminders: Reminder[] = [];
  const ids = new Set<string>();
  for (const entry of body.reminders as unknown[]) {
    const r = (entry ?? {}) as Record<string, unknown>;
    const completedAt = typeof r.completedAt === 'string' ? new Date(r.completedAt) : null;
    if (
      typeof r.id !== 'string' || !r.id || ids.has(r.id) ||
      typeof r.title !== 'string' ||
      !isTaskListKey(r.list) ||
      typeof r.priority !== 'number' ||
      typeof r.done !== 'boolean' ||
      (r.due != null && typeof r.due !== 'string') ||
      (completedAt && !Number.isFinite(completedAt.getTime()))
    ) {
      return { ok: false, error: `reminder ${reminders.length} is malformed` };
    }
    ids.add(r.id);
    reminders.push({
      id: r.id,
      taskId: typeof r.taskId === 'string' ? r.taskId : null,
      title: r.title,
      list: r.list,
      priority: priorityFromReminder(r.priority),
      due: (r.due as string | null | undefined) ?? null,
      done: r.done,
      completedAt,
      recurring: r.recurring === true,
    });
  }
  return { ok: true, reminders, lists: body.lists as TaskListKey[] };
}

/**
 * `due` is sent as '' to clear it: a JSON null and a missing key decode the same in Swift,
 * and "remove the date" must not be confused with "leave the date alone".
 */
export function serializeCommand(command: BridgeCommand) {
  const { priority, due, ...rest } = command.fields;
  return {
    ...command,
    fields: {
      ...rest,
      ...(priority === undefined ? {} : { priority: priorityToReminder(priority) }),
      ...(due === undefined ? {} : { due: due ?? '' }),
    },
  };
}
