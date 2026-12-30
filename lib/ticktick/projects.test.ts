import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildListKeyByProjectId } from './projects';

test('buildListKeyByProjectId matches list names case-insensitively', () => {
  const map = buildListKeyByProjectId(
    [
      { id: 'p1', name: 'Work' },
      { id: 'p2', name: 'study' },
      { id: 'p3', name: '  HUSTLE  ' },
    ],
    null
  );

  assert.equal(map.get('p1'), 'work');
  assert.equal(map.get('p2'), 'study');
  assert.equal(map.get('p3'), 'hustle');
});

test('buildListKeyByProjectId ignores lists that are not one of ours', () => {
  const map = buildListKeyByProjectId([{ id: 'p1', name: 'Groceries' }], null);
  assert.equal(map.size, 0);
});

test('buildListKeyByProjectId keys the inbox off its id, never its localized name', () => {
  // The same account has returned both "Inbox" and "收集箱" for this list, so the name is
  // not a usable key — only inboxId is.
  const map = buildListKeyByProjectId([{ id: 'p1', name: '收集箱' }], 'inbox123');

  assert.equal(map.get('inbox123'), 'inbox');
  assert.equal(map.get('p1'), undefined);
});

test('buildListKeyByProjectId skips archived lists so an old "Work" cannot shadow the live one', () => {
  const map = buildListKeyByProjectId(
    [
      { id: 'old', name: 'Work', closed: true },
      { id: 'live', name: 'Work' },
    ],
    null
  );

  assert.equal(map.get('old'), undefined);
  assert.equal(map.get('live'), 'work');
});
