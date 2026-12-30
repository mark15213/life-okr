import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  CAPTURE_LIST_KEYS,
  TASK_LISTS,
  TASK_LIST_KEYS,
  isTaskListKey,
} from './lists';

test('every list has its own colour, so a dot identifies the list unambiguously', () => {
  const colors = TASK_LIST_KEYS.map((key) => TASK_LISTS[key].color);
  assert.equal(new Set(colors).size, colors.length, `duplicate colour in ${colors.join(', ')}`);
});

test('list colours are literal hex, not Tailwind classes that lib/ cannot ship', () => {
  for (const key of TASK_LIST_KEYS) {
    assert.match(TASK_LISTS[key].color, /^#[0-9a-f]{6}$/, `${key} colour`);
  }
});

test('capture lists carry the hex the analytics chart already plots them with', () => {
  // These are the values in CategoryBreakdown's CATEGORIES table. The panel and the chart
  // describe the same four buckets, so a category must not change colour between them.
  assert.equal(TASK_LISTS.work.color, '#7c3aed');
  assert.equal(TASK_LISTS.study.color, '#0891b2');
  assert.equal(TASK_LISTS.hustle.color, '#d97706');
  assert.equal(TASK_LISTS.life.color, '#e11d48');
});

test('inbox is readable but never a capture target', () => {
  assert.ok(TASK_LIST_KEYS.includes('inbox'));
  assert.ok(!(CAPTURE_LIST_KEYS as readonly string[]).includes('inbox'));
});

test('isTaskListKey rejects anything that is not a known list', () => {
  assert.ok(isTaskListKey('work'));
  assert.ok(isTaskListKey('inbox'));
  assert.ok(!isTaskListKey('Work'));
  assert.ok(!isTaskListKey('errands'));
  assert.ok(!isTaskListKey(undefined));
  assert.ok(!isTaskListKey(42));
});
