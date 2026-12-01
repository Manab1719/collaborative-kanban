import test from 'node:test';
import assert from 'node:assert/strict';
import { reducer, initialState, deriveTasks, positionAt } from './boardState.ts';
import type { Task } from './types.ts';

const mk = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: id, description: '', priority: 'low', assignee: '', status: 'todo',
  position: 1024, updatedAt: '2026-01-01T00:00:00.000Z', ...over,
});
const get = (s: ReturnType<typeof reducer>, id: string) => deriveTasks(s).find((t) => t.id === id);

test('remote event does not overwrite a pending local change', () => {
  let s = reducer(initialState, { type: 'snapshot', tasks: [mk('a')] });
  s = reducer(s, { type: 'opStart', op: { opId: '1', kind: 'update', id: 'a', patch: { status: 'done', position: 5 } } });
  // someone else edits the title and priority meanwhile
  s = reducer(s, { type: 'remoteUpsert', task: mk('a', { title: 'Remote title', priority: 'high', updatedAt: '2026-01-01T00:00:01.000Z' }) });
  const t = get(s, 'a')!;
  assert.equal(t.status, 'done');        // local pending change kept
  assert.equal(t.position, 5);
  assert.equal(t.title, 'Remote title'); // non-conflicting remote change applied
  assert.equal(t.priority, 'high');
});

test('rollback keeps remote changes that arrived during the request', () => {
  let s = reducer(initialState, { type: 'snapshot', tasks: [mk('a')] });
  s = reducer(s, { type: 'opStart', op: { opId: '1', kind: 'update', id: 'a', patch: { title: 'Mine' } } });
  s = reducer(s, { type: 'remoteUpsert', task: mk('a', { title: 'Theirs', updatedAt: '2026-01-01T00:00:02.000Z' }) });
  assert.equal(get(s, 'a')!.title, 'Mine');
  s = reducer(s, { type: 'opFail', opId: '1' });
  assert.equal(get(s, 'a')!.title, 'Theirs');
});

test('rolling back one op keeps other pending ops on the same task', () => {
  let s = reducer(initialState, { type: 'snapshot', tasks: [mk('a')] });
  s = reducer(s, { type: 'opStart', op: { opId: '1', kind: 'update', id: 'a', patch: { title: 'T1' } } });
  s = reducer(s, { type: 'opStart', op: { opId: '2', kind: 'update', id: 'a', patch: { priority: 'high' } } });
  s = reducer(s, { type: 'opFail', opId: '1' });
  const t = get(s, 'a')!;
  assert.equal(t.title, 'a');
  assert.equal(t.priority, 'high');
});

test('stale events are ignored; success settles op and confirmed atomically', () => {
  let s = reducer(initialState, { type: 'snapshot', tasks: [mk('a', { updatedAt: '2026-01-01T00:00:05.000Z', title: 'new' })] });
  s = reducer(s, { type: 'remoteUpsert', task: mk('a', { title: 'old', updatedAt: '2026-01-01T00:00:01.000Z' }) });
  assert.equal(get(s, 'a')!.title, 'new');
  s = reducer(s, { type: 'opStart', op: { opId: '1', kind: 'update', id: 'a', patch: { title: 'mine' } } });
  s = reducer(s, { type: 'opSuccess', opId: '1', task: mk('a', { title: 'mine', updatedAt: '2026-01-01T00:00:09.000Z' }) });
  assert.equal(s.ops.length, 0);
  assert.equal(get(s, 'a')!.title, 'mine');
});

test('create, delete, and remote delete', () => {
  let s = reducer(initialState, { type: 'snapshot', tasks: [mk('a'), mk('b')] });
  s = reducer(s, { type: 'opStart', op: { opId: '1', kind: 'create', task: mk('c') } });
  assert.ok(get(s, 'c'));
  s = reducer(s, { type: 'opFail', opId: '1' });
  assert.equal(get(s, 'c'), undefined);
  s = reducer(s, { type: 'opStart', op: { opId: '2', kind: 'delete', id: 'a' } });
  assert.equal(get(s, 'a'), undefined);
  s = reducer(s, { type: 'opFail', opId: '2' });
  assert.ok(get(s, 'a'));
  s = reducer(s, { type: 'remoteDelete', id: 'b' });
  assert.equal(get(s, 'b'), undefined);
});

test('positionAt', () => {
  assert.equal(positionAt([], 0), 1024);
  assert.equal(positionAt([{ position: 10 }], 0), 10 - 1024);
  assert.equal(positionAt([{ position: 10 }], 1), 10 + 1024);
  assert.equal(positionAt([{ position: 10 }, { position: 20 }], 1), 15);
});
