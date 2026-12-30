import type { TaskListKey } from './lists';
import { normalizeDue, normalizeTitle, type TaskFields, type TaskStatus } from './tasks';

/** What a reminder looked like: the task fields plus whether it is ticked off. */
export interface ReminderState extends TaskFields {
  done: boolean;
}

export interface Reminder extends ReminderState {
  id: string;
  /** Set by the bridge on reminders it created itself, so a lost reply cannot duplicate one. */
  taskId: string | null;
  completedAt: Date | null;
  recurring: boolean;
}

export interface StoredTask extends TaskFields {
  id: string;
  notes: string;
  status: TaskStatus;
  closedAt: Date | null;
  reminderId: string | null;
  /** Last state seen in Reminders: the common ancestor both sides are compared against. */
  synced: ReminderState | null;
}

export type BridgeCommand =
  | { op: 'create'; taskId: string; fields: ReminderState; notes: string }
  | { op: 'update'; reminderId: string; fields: Partial<ReminderState> };

export interface ReconcileInput {
  /** Every open task, plus closed ones the reminders below refer to. */
  tasks: StoredTask[];
  reminders: Reminder[];
  /** Lists the bridge could read. A list missing here says nothing about its tasks. */
  lists: TaskListKey[];
  /** Reminders finished before this are the user's older history and stay out of the totals. */
  since: Date;
  now: Date;
  newId: () => string;
}

export interface ReconcileResult {
  changed: StoredTask[];
  commands: BridgeCommand[];
  /** Instants whose day totals may have moved. */
  affected: Date[];
  warnings: string[];
}

const FIELDS = ['title', 'list', 'priority', 'due'] as const;

/** EventKit counts 1 (highest) to 9, 0 for none; Reminders itself only offers three levels. */
export function priorityFromReminder(value: number): number {
  if (value >= 1 && value <= 4) return 5;
  if (value === 5) return 3;
  return value >= 6 && value <= 9 ? 1 : 0;
}

export function priorityToReminder(value: number): number {
  return value === 5 ? 1 : value === 3 ? 5 : value === 1 ? 9 : 0;
}

function stateOf(reminder: Reminder): ReminderState {
  const { title, list, priority, due, done } = reminder;
  return { title: normalizeTitle(title), list, priority, due: normalizeDue(due), done };
}

function sameState(a: ReminderState, b: ReminderState): boolean {
  return a.done === b.done && FIELDS.every((field) => a[field] === b[field]);
}

function wantedState(task: StoredTask): ReminderState {
  const { title, list, priority, due } = task;
  return { title, list, priority, due, done: task.status !== 'open' };
}

/**
 * Three-way merge of Hustle's tasks with one snapshot of Apple Reminders.
 *
 * For each field, whichever side moved away from `synced` wins, and Hustle wins if both did.
 * There are no acknowledgements: a command is simply issued again until a later snapshot
 * shows it took effect, so a crash or dropped reply anywhere heals on the next run.
 */
export function reconcile(input: ReconcileInput): ReconcileResult {
  const { reminders, since, now, newId } = input;
  const lists = new Set(input.lists);
  const tasks = input.tasks.map((task) => ({ ...task }));
  const before = new Map(input.tasks.map((task) => [task.id, JSON.stringify(task)]));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const byReminder = new Map(tasks.flatMap((t) => (t.reminderId ? [[t.reminderId, t] as const] : [])));

  const commands: BridgeCommand[] = [];
  const warnings: string[] = [];
  const affected: Date[] = [];
  const seen = new Set<string>();
  /** Titles of repeating tasks dropped as "won't do" whose reminder has moved on. */
  const droppedRepeats: string[] = [];
  const unlinked: Reminder[] = [];

  for (const reminder of reminders) {
    let task = byReminder.get(reminder.id);
    const state = stateOf(reminder);

    if (!task && reminder.taskId) {
      const created = byId.get(reminder.taskId);
      if (created && !created.reminderId) {
        created.reminderId = reminder.id;
        // Nothing was agreed on yet, so any difference is Hustle's edit since the create.
        created.synced = state;
        byReminder.set(reminder.id, created);
        task = created;
      }
    }
    if (!task) {
      unlinked.push(reminder);
      continue;
    }
    seen.add(task.id);

    if (task.status === 'deleted') {
      // Gone from an earlier snapshot, back now: a restore, or iCloud catching up.
      if (state.done) continue;
      const { title, list, priority, due } = state;
      Object.assign(task, { title, list, priority, due, status: 'open', closedAt: null, synced: state });
      continue;
    }

    const base = task.synced ?? state;
    const rolledOver =
      task.status !== 'open' && !state.done && !base.done && reminder.recurring && state.due !== base.due;

    if (rolledOver) {
      // Ticking off a repeating reminder advances it and leaves a finished copy behind. The
      // copy is imported below as the completion; this row carries on as the next occurrence.
      // Re-sending "done" here would instead burn through every future occurrence.
      if (task.status === 'wont_do') droppedRepeats.push(task.title);
      if (task.closedAt) affected.push(task.closedAt);
      task.status = 'open';
      task.closedAt = null;
      task.due = state.due;
    }

    for (const field of FIELDS) {
      if (state[field] !== base[field] && task[field] === base[field]) {
        Object.assign(task, { [field]: state[field] });
      }
    }

    const taskDone = task.status !== 'open';
    if (!rolledOver && state.done !== base.done && taskDone === base.done) {
      if (task.closedAt) affected.push(task.closedAt);
      task.status = state.done ? 'completed' : 'open';
      task.closedAt = state.done ? (reminder.completedAt ?? now) : null;
    }

    // Only when it differs: JSONB does not keep key order, and `changed` compares text.
    if (!task.synced || !sameState(task.synced, state)) task.synced = state;

    const wanted = wantedState(task);
    const fields = Object.fromEntries(
      Object.entries(wanted).filter(([key, value]) => value !== state[key as keyof ReminderState])
    ) as Partial<ReminderState>;
    if (Object.keys(fields).length > 0) {
      commands.push({ op: 'update', reminderId: reminder.id, fields });
    }
  }

  for (const reminder of unlinked) {
    const { done, ...fields } = stateOf(reminder);
    if (done && (!reminder.completedAt || reminder.completedAt < since)) continue;

    let status: TaskStatus = done ? 'completed' : 'open';
    if (done) {
      const dropped = droppedRepeats.indexOf(fields.title);
      if (dropped >= 0) {
        droppedRepeats.splice(dropped, 1);
        status = 'wont_do';
      }
    }
    const task: StoredTask = {
      id: newId(),
      ...fields,
      notes: '',
      status,
      closedAt: done ? reminder.completedAt : null,
      reminderId: reminder.id,
      synced: { ...fields, done },
    };
    tasks.push(task);
    seen.add(task.id);
  }

  const linkedOpen = tasks.filter((t) => t.status === 'open' && t.reminderId);
  const missing = linkedOpen.filter((t) => !seen.has(t.id) && lists.has(t.synced?.list ?? t.list));
  if (missing.length > 3 && missing.length > linkedOpen.length / 2) {
    // Far likelier to be iCloud signed out or still loading than a deliberate clear-out.
    warnings.push(`${missing.length} of ${linkedOpen.length} linked tasks are missing from Reminders; kept them`);
  } else {
    for (const task of missing) {
      task.status = 'deleted';
      task.closedAt = now;
    }
  }

  const unavailable = new Set<TaskListKey>();
  for (const task of tasks) {
    if (task.status !== 'open' || task.reminderId) continue;
    if (lists.has(task.list)) {
      commands.push({ op: 'create', taskId: task.id, fields: wantedState(task), notes: task.notes });
    } else {
      unavailable.add(task.list);
    }
  }
  if (unavailable.size > 0) warnings.push(`Reminders has no list for: ${[...unavailable].join(', ')}`);

  const changed = tasks.filter((task) => before.get(task.id) !== JSON.stringify(task));
  for (const task of changed) if (task.closedAt) affected.push(task.closedAt);

  return { changed, commands, affected, warnings };
}
