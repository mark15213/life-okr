import type { TaskListKey } from './lists';
import { TASK_GROUPS, type PanelTask, type TaskGroup } from './task-groups';
import { APP_TZ } from '../app-tz';
import { getDateString, getDayRange } from './day';

export { APP_TZ };

export type { PanelTask, TaskGroup };

export type TaskStatus = 'open' | 'completed' | 'wont_do' | 'deleted';

/** The part of a task that Apple Reminders also stores. */
export interface TaskFields {
  title: string;
  list: TaskListKey;
  /** 5 high, 3 medium, 1 low, 0 none. */
  priority: number;
  /** `YYYY-MM-DD` for an all-day task, `YYYY-MM-DDTHH:MM:00Z` for a timed one. */
  due: string | null;
}

export interface Task extends TaskFields {
  id: string;
}

const ALL_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isAllDay(due: string): boolean {
  return ALL_DAY.test(due);
}

/**
 * One spelling per due date. Reminders keeps minutes, not seconds, so anything finer would
 * never compare equal to what comes back and would be rewritten on every sync.
 */
export function normalizeDue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (ALL_DAY.test(raw)) return Number.isFinite(Date.parse(raw)) ? raw : null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return `${new Date(ms).toISOString().slice(0, 16)}:00Z`;
}

export function normalizeTitle(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 500).trim() || '(untitled)';
}

function shiftDays(ymdString: string, days: number): string {
  const [y, m, d] = ymdString.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return shifted.toISOString().slice(0, 10);
}

/** The due instant in epoch ms. An all-day task is due at the last instant of its day. */
export function effectiveDueMs(due: string | null, timeZone: string = APP_TZ): number | null {
  if (!due) return null;
  if (isAllDay(due)) return getDayRange(due, timeZone).endMs - 1;
  const ms = Date.parse(due);
  return Number.isFinite(ms) ? ms : null;
}

export function classifyDue(
  due: string | null,
  now: Date,
  timeZone: string = APP_TZ
): TaskGroup {
  const dueMs = effectiveDueMs(due, timeZone);
  if (due === null || dueMs === null) return 'undated';

  const today = getDateString(now, timeZone);
  const dueDay = getDateString(new Date(dueMs), timeZone);

  if (dueDay < today) return 'overdue';
  // A timed task whose moment has passed is overdue even though it is still "today", which is
  // also how Reminders shows it.
  if (!isAllDay(due) && dueMs < now.getTime()) return 'overdue';
  if (dueDay === today) return 'today';
  if (dueDay === shiftDays(today, 1)) return 'tomorrow';
  return 'later';
}

export function formatDueLabel(
  due: string | null,
  now: Date,
  timeZone: string = APP_TZ
): string | null {
  const dueMs = effectiveDueMs(due, timeZone);
  if (due === null || dueMs === null) return null;

  const today = getDateString(now, timeZone);
  const dueDay = getDateString(new Date(dueMs), timeZone);

  if (isAllDay(due)) {
    if (dueDay === today) return 'Today';
    if (dueDay === shiftDays(today, 1)) return 'Tomorrow';
    if (dueDay === shiftDays(today, -1)) return 'Yesterday';
    return new Date(dueMs).toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric' });
  }

  const time = new Date(dueMs).toLocaleTimeString('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  });
  if (dueDay === today) return time;
  if (dueDay === shiftDays(today, 1)) return `Tomorrow ${time}`;

  const date = new Date(dueMs).toLocaleDateString('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
  });
  return `${date} ${time}`;
}

export function toPanelTask(task: Task, now: Date, timeZone: string = APP_TZ): PanelTask {
  return {
    id: task.id,
    title: task.title,
    list: task.list,
    priority: task.priority,
    group: classifyDue(task.due, now, timeZone),
    dueLabel: formatDueLabel(task.due, now, timeZone),
    dueAt: effectiveDueMs(task.due, timeZone),
  };
}

/**
 * Soonest first, then most urgent. Undated tasks sort by priority alone and land last via
 * their group. Ties break on id so repeated fetches never reshuffle rows under the cursor.
 */
export function sortPanelTasks(tasks: PanelTask[]): PanelTask[] {
  const order = new Map(TASK_GROUPS.map((g, i) => [g, i]));
  return [...tasks].sort((a, b) => {
    const byGroup = (order.get(a.group) ?? 0) - (order.get(b.group) ?? 0);
    if (byGroup !== 0) return byGroup;

    if (a.dueAt !== null && b.dueAt !== null && a.dueAt !== b.dueAt) return a.dueAt - b.dueAt;

    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.id.localeCompare(b.id);
  });
}
