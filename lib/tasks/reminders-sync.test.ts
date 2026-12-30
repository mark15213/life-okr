import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { bridgeAuthorized, parseSnapshot, serializeCommand } from './bridge';
import { TASK_LIST_KEYS, type TaskListKey } from './lists';
import type { Query } from './query';
import { closeTask, createTask, listOpenTasks, saveFocusSession, syncReminders, TaskNotFoundError } from './store';
import { recomputeDays, writeCutover } from './stats';

const pg = new PGlite();
const db: Query = async (text, args = []) => (await pg.query<Record<string, unknown>>(text, args)).rows;

before(async () => {
  // The columns of the pre-existing tables that this code touches.
  await pg.exec(`
    CREATE TABLE daily_records (id SERIAL PRIMARY KEY, date DATE NOT NULL UNIQUE,
      focus_minutes_ticktick INT NOT NULL DEFAULT 0, tasks_completed_ticktick INT NOT NULL DEFAULT 0,
      ticktick_synced_at TIMESTAMP);
    CREATE TABLE daily_category_stats (date DATE NOT NULL REFERENCES daily_records(date),
      category TEXT NOT NULL, focus_minutes INT NOT NULL, tasks_completed INT NOT NULL,
      PRIMARY KEY (date, category));
    CREATE TABLE app_state (key TEXT PRIMARY KEY, value JSONB NOT NULL,
      version BIGINT NOT NULL DEFAULT 1, updated_at TIMESTAMP NOT NULL DEFAULT NOW());`);
  const ddl = await readFile('scripts/tasks.sql', 'utf8');
  await pg.exec(ddl);
  await pg.exec(ddl);
});
after(() => pg.close());

/** Raw EventKit-side view, as the bridge would send it. */
interface Item {
  id: string; taskId?: string; title: string; list: TaskListKey; priority: number;
  due: string | null; done: boolean; completedAt: string | null; recurring: boolean;
}

/** A stand-in for Reminders plus the bridge, going through the real wire format. */
class Phone {
  items: Item[] = [];
  lists: TaskListKey[] = [...TASK_LIST_KEYS];
  private next = 1;

  add(fields: Partial<Item>): Item {
    const item: Item = { id: `r${this.next++}`, title: 'x', list: 'inbox', priority: 0, due: null,
      done: false, completedAt: null, recurring: false, ...fields };
    this.items.push(item);
    return item;
  }

  async round(now: Date) {
    const wire = parseSnapshot(JSON.parse(JSON.stringify({ lists: this.lists, reminders: this.items })));
    assert.ok(wire.ok);
    const result = await syncReminders(db, wire, now);
    return { ...result, commands: result.commands.map(serializeCommand) };
  }

  /** Sync until quiet, as the bridge does. Fails if it never settles. */
  async sync(now: Date) {
    for (let pass = 0; pass < 4; pass++) {
      const { commands } = await this.round(now);
      if (commands.length === 0) return;
      for (const command of commands) {
        const fields = { ...command.fields, ...('due' in command.fields ? { due: command.fields.due || null } : {}) };
        if (command.op === 'create') this.add({ ...fields, taskId: command.taskId });
        else {
          const item = this.items.find((i) => i.id === command.reminderId)!;
          if (item.recurring && fields.done) this.tickRepeating(item, '2026-12-31', now);
          else Object.assign(item, fields, fields.done ? { completedAt: now.toISOString() } : {});
        }
      }
    }
    assert.fail('sync did not settle');
  }

  tickRepeating(item: Item, nextDue: string, now: Date) {
    this.add({ ...item, id: `r${this.next++}`, taskId: undefined, done: true, recurring: false, completedAt: now.toISOString() });
    item.due = nextDue;
  }
}

const T0 = new Date('2026-12-30T02:00:00Z'); // 10:00 in Shanghai
const T1 = new Date('2026-12-30T03:00:00Z');
let phone: Phone;

beforeEach(async () => {
  await pg.exec('DELETE FROM tasks; DELETE FROM focus_sessions; DELETE FROM daily_category_stats; DELETE FROM daily_records; DELETE FROM app_state;');
  await writeCutover(db, '2026-12-30');
  phone = new Phone();
});

const totals = async (date = '2026-12-30') => {
  const [row] = await db(`SELECT * FROM daily_records WHERE date = $1::text::date`, [date]);
  return row ? { focus: row.focus_minutes_ticktick, tasks: row.tasks_completed_ticktick } : null;
};
const statusOf = async (id: string) => (await db('SELECT status FROM tasks WHERE id = $1', [id]))[0]?.status;

test('a task added in Hustle appears in Reminders once, and settles', async () => {
  const task = await createTask(db, 'Write report', 'work', T0);
  await phone.sync(T0);
  await phone.sync(T1);
  assert.equal(phone.items.length, 1);
  assert.deepEqual(
    { title: phone.items[0].title, list: phone.items[0].list, priority: phone.items[0].priority, due: phone.items[0].due },
    { title: 'Write report', list: 'work', priority: 1, due: '2026-12-30' }
  );
  assert.deepEqual((await listOpenTasks(db)).map((t) => t.id), [task.id]);
});

test('a reply lost after the reminder was created does not create a second one', async () => {
  const task = await createTask(db, 'Once', 'work', T0);
  await phone.round(T0);
  phone.add({ taskId: task.id, title: 'Once', list: 'work', priority: 1, due: '2026-12-30' });
  await phone.sync(T1);
  assert.equal(phone.items.length, 1);
  assert.equal((await listOpenTasks(db)).length, 1);
});

test('a reminder added on the phone appears in Hustle, and ticking it there counts for its list', async () => {
  const item = phone.add({ title: 'Gym', list: 'life' });
  await phone.sync(T0);
  assert.deepEqual((await listOpenTasks(db)).map((t) => [t.title, t.list]), [['Gym', 'life']]);

  Object.assign(item, { done: true, completedAt: T1.toISOString() });
  await phone.sync(T1);
  await phone.sync(T1);
  assert.equal((await listOpenTasks(db)).length, 0);
  assert.deepEqual(await totals(), { focus: 0, tasks: 1 });
  assert.deepEqual(
    (await db('SELECT category, tasks_completed FROM daily_category_stats')).map((r) => ({ ...r })),
    [{ category: 'life', tasks_completed: 1 }]
  );
});

test('completing in Hustle counts immediately and ticks the reminder on the next sync', async () => {
  const task = await createTask(db, 'Ship', 'hustle', T0);
  await phone.sync(T0);
  await closeTask(db, task.id, 'complete', T1);
  assert.deepEqual(await totals(), { focus: 0, tasks: 1 });
  await phone.sync(T1);
  assert.equal(phone.items[0].done, true);
  assert.deepEqual(await totals(), { focus: 0, tasks: 1 });
  await assert.rejects(closeTask(db, task.id, 'complete', T1), TaskNotFoundError);
});

test("won't do ticks the reminder but never counts", async () => {
  const task = await createTask(db, 'Skip', 'work', T0);
  await phone.sync(T0);
  await closeTask(db, task.id, 'wont-do', T1);
  await phone.sync(T1);
  await phone.sync(T1);
  assert.equal(phone.items[0].done, true);
  assert.equal(await statusOf(task.id), 'wont_do');
  assert.deepEqual(await totals(), { focus: 0, tasks: 0 });
});

test('edits on the phone come across; un-ticking there reopens and uncounts', async () => {
  const task = await createTask(db, 'Draft', 'work', T0);
  await phone.sync(T0);
  Object.assign(phone.items[0], { title: 'Draft v2', list: 'study', due: '2026-12-31T06:30:00Z' });
  await phone.sync(T0);
  const [edited] = await listOpenTasks(db);
  assert.deepEqual([edited.title, edited.list, edited.due], ['Draft v2', 'study', '2026-12-31T06:30:00Z']);

  await closeTask(db, task.id, 'complete', T1);
  await phone.sync(T1);
  Object.assign(phone.items[0], { done: false, completedAt: null });
  await phone.sync(T1);
  assert.equal(await statusOf(task.id), 'open');
  assert.deepEqual(await totals(), { focus: 0, tasks: 0 });
});

test('deleting a reminder removes the task; a restored one comes back', async () => {
  const task = await createTask(db, 'Oops', 'work', T0);
  await phone.sync(T0);
  const [item] = phone.items.splice(0, 1);
  await phone.sync(T1);
  assert.equal(await statusOf(task.id), 'deleted');
  assert.equal(phone.items.length, 0);
  phone.items.push(item);
  await phone.sync(T1);
  assert.equal(await statusOf(task.id), 'open');
});

test('an empty snapshot or an unreadable list never wipes tasks', async () => {
  for (let i = 0; i < 6; i++) await createTask(db, `t${i}`, 'work', T0);
  await phone.sync(T0);
  const items = phone.items;

  phone.items = [];
  const signedOut = await phone.round(T1);
  assert.equal((await listOpenTasks(db)).length, 6);
  assert.equal(signedOut.warnings.length, 1);
  assert.equal(signedOut.commands.length, 0);

  phone.items = items.slice(0, 5);
  phone.lists = ['study'];
  await phone.round(T1);
  assert.equal((await listOpenTasks(db)).length, 6);
});

test('ticking a repeating reminder on the phone counts once and keeps the next occurrence', async () => {
  const item = phone.add({ title: 'Water plants', list: 'life', due: '2026-12-30', recurring: true });
  await phone.sync(T0);
  phone.tickRepeating(item, '2026-12-31', T1);
  await phone.sync(T1);
  await phone.sync(T1);
  assert.deepEqual((await listOpenTasks(db)).map((t) => t.due), ['2026-12-31']);
  assert.deepEqual(await totals(), { focus: 0, tasks: 1 });
});

for (const [outcome, counted] of [['complete', 1], ['wont-do', 0]] as const) {
  test(`${outcome} on a repeating task in Hustle advances it by exactly one occurrence`, async () => {
    phone.add({ title: 'Water plants', list: 'life', due: '2026-12-30', recurring: true });
    await phone.sync(T0);
    const [task] = await listOpenTasks(db);
    await closeTask(db, task.id, outcome, T1);
    await phone.sync(T1);
    await phone.sync(T1);
    assert.deepEqual((await listOpenTasks(db)).map((t) => t.due), ['2026-12-31']);
    assert.equal(phone.items.filter((i) => i.done).length, 1);
    assert.deepEqual(await totals(), { focus: 0, tasks: counted });
  });
}

test('reminders finished before the first sync stay out of the totals', async () => {
  phone.add({ title: 'Old', done: true, completedAt: '2026-12-30T01:00:00Z' });
  await phone.sync(T0);
  assert.equal((await db('SELECT 1 FROM tasks')).length, 0);
  assert.equal(await totals(), null);
});

test('a late sync files a completion under the day it happened', async () => {
  const item = phone.add({ title: 'Late', list: 'work' });
  await phone.sync(T0);
  Object.assign(item, { done: true, completedAt: '2026-12-30T15:59:00Z' });
  await phone.sync(new Date('2027-01-05T00:00:00Z'));
  assert.deepEqual(await totals('2026-12-30'), { focus: 0, tasks: 1 });
  assert.equal(await totals('2027-01-05'), null);
});

test('focus is stored once per session id and filed under the task list', async () => {
  const task = await createTask(db, 'Read', 'study', T0);
  const session = { sessionId: 'a'.repeat(24), taskId: task.id, fallbackTitle: '',
    startedAt: T0, endedAt: new Date(T0.getTime() + 30 * 60_000), pausedSeconds: 300 };
  await saveFocusSession(db, session, T1);
  await saveFocusSession(db, session, T1);
  assert.deepEqual(await totals(), { focus: 25, tasks: 0 });
  assert.equal((await db('SELECT category FROM daily_category_stats'))[0].category, 'study');
});

test('days before the cutover are never rewritten', async () => {
  await db(`INSERT INTO daily_records (date, focus_minutes_ticktick, tasks_completed_ticktick) VALUES ('2026-12-29', 90, 4)`);
  await recomputeDays(db, ['2026-12-29', '2026-12-30'], T0);
  assert.deepEqual(await totals('2026-12-29'), { focus: 90, tasks: 4 });
  assert.deepEqual(await totals('2026-12-30'), { focus: 0, tasks: 0 });
});

test('an unchanged snapshot writes nothing', async () => {
  phone.add({ title: 'Same', due: '2026-12-31', priority: 5 });
  await phone.sync(T0);
  assert.equal((await phone.round(T1)).changed, 0);
});

test('the wire format rejects bad snapshots whole and spells out a cleared due date', () => {
  const good = { id: 'r1', title: 'x', list: 'work', priority: 0, done: false };
  assert.ok(parseSnapshot({ lists: ['work'], reminders: [good] }).ok);
  for (const bad of [null, {}, { lists: ['Work'], reminders: [] }, { lists: [], reminders: [{ ...good, list: 'shared' }] },
    { lists: [], reminders: [good, good] }, { lists: [], reminders: [{ ...good, completedAt: 'never' }] }]) {
    assert.equal(parseSnapshot(bad).ok, false);
  }
  assert.deepEqual(serializeCommand({ op: 'update', reminderId: 'r1', fields: { due: null, priority: 5 } }).fields, { due: '', priority: 1 });
});

test('the bridge is refused without a configured, matching secret', () => {
  assert.equal(bridgeAuthorized('Bearer s3cret', 's3cret'), true);
  assert.equal(bridgeAuthorized('Bearer nope', 's3cret'), false);
  assert.equal(bridgeAuthorized(null, 's3cret'), false);
  assert.equal(bridgeAuthorized('Bearer ', undefined), false);
});
