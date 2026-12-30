/**
 * The five buckets the task panel exposes. The first four are Apple Reminders lists named
 * Work / Study / Hustle / Life; `inbox` is whichever list Reminders files new items in by
 * default, whatever it is called.
 */
export const TASK_LIST_KEYS = ['work', 'study', 'hustle', 'life', 'inbox'] as const;

export type TaskListKey = (typeof TASK_LIST_KEYS)[number];

/** Lists you can capture *into*. Inbox is readable but is never a capture target. */
export const CAPTURE_LIST_KEYS = ['work', 'study', 'hustle', 'life'] as const;

export interface TaskListMeta {
  key: TaskListKey;
  label: string;
  /**
   * The colour that identifies this list wherever it appears. A literal rather than a
   * Tailwind class on purpose: `lib/` is outside the configured content globs, so a class
   * named only here would be dropped from the stylesheet and the dot would render invisible.
   */
  color: string;
}

/**
 * One colour vocabulary for the categories across the whole app — the panel's list dots and
 * the analytics stacks are the same four buckets, so `CategoryBreakdown` imports this table
 * rather than keeping its own. A category cannot mean amber on one screen and rose on another.
 */
export const TASK_LISTS: Record<TaskListKey, TaskListMeta> = {
  work: { key: 'work', label: 'Work', color: '#7c3aed' },
  study: { key: 'study', label: 'Study', color: '#0891b2' },
  hustle: { key: 'hustle', label: 'Hustle', color: '#d97706' },
  life: { key: 'life', label: 'Life', color: '#e11d48' },
  inbox: { key: 'inbox', label: 'Inbox', color: '#64748b' },
};

export function isTaskListKey(value: unknown): value is TaskListKey {
  return typeof value === 'string' && (TASK_LIST_KEYS as readonly string[]).includes(value);
}
