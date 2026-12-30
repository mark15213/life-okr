import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  classifyDue,
  effectiveDueMs,
  formatDueLabel,
  normalizeDue,
  normalizeTitle,
  sortPanelTasks,
  toPanelTask,
  type PanelTask,
} from './tasks';

const TZ = 'Asia/Shanghai';

/** 2026-08-03 12:00 in Asia/Shanghai. Every case below is read relative to this instant. */
const NOW = new Date('2026-08-03T04:00:00.000Z');

test('effectiveDueMs puts an all-day task at the last instant of its day', () => {
  const ms = effectiveDueMs('2026-08-03', TZ);
  assert.equal(ms, Date.parse('2026-08-03T16:00:00.000Z') - 1);
});

test('effectiveDueMs leaves a timed task where it is and is null without a usable date', () => {
  assert.equal(effectiveDueMs('2026-08-03T10:00:00Z', TZ), Date.parse('2026-08-03T10:00:00Z'));
  assert.equal(effectiveDueMs(null, TZ), null);
  assert.equal(effectiveDueMs('not a date', TZ), null);
});

test('normalizeDue gives each due date a single spelling, to the minute', () => {
  assert.equal(normalizeDue('2026-08-03'), '2026-08-03');
  assert.equal(normalizeDue('2026-08-03T18:00:27.481+08:00'), '2026-08-03T10:00:00Z');
  assert.equal(normalizeDue('2026-13-45'), null);
  assert.equal(normalizeDue('soon'), null);
  assert.equal(normalizeDue(null), null);
});

test('normalizeTitle collapses whitespace and gives an empty title a placeholder', () => {
  assert.equal(normalizeTitle('  buy\n milk '), 'buy milk');
  assert.equal(normalizeTitle('   '), '(untitled)');
});

test('classifyDue puts an all-day task due today in today, not overdue', () => {
  const allDayToday = '2026-08-03';
  assert.equal(classifyDue(allDayToday, NOW, TZ), 'today');
});

test('classifyDue treats a timed task whose moment has passed as overdue', () => {
  // 09:00 local, and it is 12:00.
  const earlierToday = '2026-08-03T01:00:00Z';
  assert.equal(classifyDue(earlierToday, NOW, TZ), 'overdue');
});

test('classifyDue keeps a timed task still ahead of now in today', () => {
  const laterToday = '2026-08-03T10:00:00Z';
  assert.equal(classifyDue(laterToday, NOW, TZ), 'today');
});

test('classifyDue separates tomorrow from later and from undated', () => {
  const tomorrow = '2026-08-04';
  const later = '2026-08-09';

  assert.equal(classifyDue(tomorrow, NOW, TZ), 'tomorrow');
  assert.equal(classifyDue(later, NOW, TZ), 'later');
  assert.equal(classifyDue(null, NOW, TZ), 'undated');
});

test('classifyDue calls yesterday overdue', () => {
  const yesterday = '2026-08-02';
  assert.equal(classifyDue(yesterday, NOW, TZ), 'overdue');
});

test('classifyDue crosses a month boundary without drifting a day', () => {
  const julyEnd = new Date('2026-07-31T04:00:00.000Z'); // Jul 31 12:00 local
  const augustFirst = '2026-08-01';
  assert.equal(classifyDue(augustFirst, julyEnd, TZ), 'tomorrow');
});

test('formatDueLabel names near days for all-day tasks and dates the far ones', () => {
  const label = (due: string) =>
    formatDueLabel(due, NOW, TZ);

  assert.equal(label('2026-08-03'), 'Today');
  assert.equal(label('2026-08-04'), 'Tomorrow');
  assert.equal(label('2026-08-02'), 'Yesterday');
  assert.equal(label('2026-08-09'), 'Aug 9');
});

test("formatDueLabel shows a timed task's clock time, qualified once it leaves today", () => {
  const label = (due: string) =>
    formatDueLabel(due, NOW, TZ);

  assert.equal(label('2026-08-03T10:00:00Z'), '18:00');
  assert.equal(label('2026-08-04T06:30:00Z'), 'Tomorrow 14:30');
  assert.equal(label('2026-08-09T06:30:00Z'), 'Aug 9 14:30');
});

test('formatDueLabel is null for an undated task', () => {
  assert.equal(formatDueLabel(null, NOW, TZ), null);
});

test('toPanelTask carries the stored fields and resolves the date ones', () => {
  const panel = toPanelTask(
    { id: 'a1', title: 'Ship', list: 'work', priority: 5, due: '2026-08-03' },
    NOW,
    TZ
  );
  assert.deepEqual(panel, {
    id: 'a1',
    title: 'Ship',
    list: 'work',
    priority: 5,
    group: 'today',
    dueLabel: 'Today',
    dueAt: Date.parse('2026-08-03T16:00:00.000Z') - 1,
  });
});

function panel(overrides: Partial<PanelTask>): PanelTask {
  return {
    id: 'x',
    title: 't',
    list: null,
    priority: 0,
    group: 'today',
    dueLabel: null,
    dueAt: null,
    ...overrides,
  };
}

test('sortPanelTasks orders overdue before today before undated', () => {
  const sorted = sortPanelTasks([
    panel({ id: 'c', group: 'undated' }),
    panel({ id: 'a', group: 'today' }),
    panel({ id: 'b', group: 'overdue' }),
  ]);

  assert.deepEqual(sorted.map((t) => t.id), ['b', 'a', 'c']);
});

test('sortPanelTasks puts the sooner due task first inside a group', () => {
  const sorted = sortPanelTasks([
    panel({ id: 'late', group: 'today', dueAt: 2000 }),
    panel({ id: 'soon', group: 'today', dueAt: 1000 }),
  ]);

  assert.deepEqual(sorted.map((t) => t.id), ['soon', 'late']);
});

test('sortPanelTasks falls back to priority when two tasks are due at the same moment', () => {
  const sorted = sortPanelTasks([
    panel({ id: 'low', group: 'today', dueAt: 1000, priority: 1 }),
    panel({ id: 'high', group: 'today', dueAt: 1000, priority: 5 }),
  ]);

  assert.deepEqual(sorted.map((t) => t.id), ['high', 'low']);
});

test('sortPanelTasks breaks ties on id, so repeated fetches never reshuffle rows', () => {
  const input = [
    panel({ id: 'b', group: 'undated', priority: 3 }),
    panel({ id: 'a', group: 'undated', priority: 3 }),
  ];

  assert.deepEqual(sortPanelTasks(input).map((t) => t.id), ['a', 'b']);
  assert.deepEqual(sortPanelTasks(input.slice().reverse()).map((t) => t.id), ['a', 'b']);
});

test('sortPanelTasks does not mutate its input', () => {
  const input = [panel({ id: 'b', group: 'undated' }), panel({ id: 'a', group: 'overdue' })];
  sortPanelTasks(input);
  assert.deepEqual(input.map((t) => t.id), ['b', 'a']);
});
