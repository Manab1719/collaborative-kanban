import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, createStore } from '../src/db.js';
import { createApp } from '../src/app.js';

async function boot(opts = {}) {
  const store = createStore(openDb(':memory:'));
  store.seedIfEmpty();
  const app = createApp({ store, adminPassword: 'secret', ...opts });
  await new Promise((r) => app.server.listen(0, r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const close = () => { app.closeAll(); app.server.close(); };
  return { store, base, close, app };
}
const json = (method, body, headers = {}) => ({
  method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});

test('board returns 4 columns in order and seeded tasks', async () => {
  const { base, close } = await boot();
  const b = await (await fetch(`${base}/api/board`)).json();
  assert.deepEqual(b.columns.map((c) => c.title), ['Backlog', 'Todo', 'In Progress', 'Done']);
  assert.ok(b.tasks.length > 0);
  close();
});

test('create / patch / delete + validation', async () => {
  const { base, close } = await boot();
  let r = await fetch(`${base}/api/tasks`, json('POST', { title: '', status: 'todo' }));
  assert.equal(r.status, 400);
  r = await fetch(`${base}/api/tasks`, json('POST', { id: 'abc', title: 'Hello', status: 'todo' }));
  assert.equal(r.status, 201);
  const t = await r.json();
  assert.equal(t.priority, 'medium');
  // idempotent retry
  r = await fetch(`${base}/api/tasks`, json('POST', { id: 'abc', title: 'Hello', status: 'todo' }));
  assert.equal(r.status, 200);
  r = await fetch(`${base}/api/tasks/abc`, json('PATCH', { status: 'done' }));
  const p = await r.json();
  assert.equal(p.status, 'done');
  assert.ok(p.position > 0);
  r = await fetch(`${base}/api/tasks/abc`, json('PATCH', { priority: 'nope' }));
  assert.equal(r.status, 400);
  r = await fetch(`${base}/api/tasks/abc`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  r = await fetch(`${base}/api/tasks/abc`, { method: 'DELETE' });
  assert.equal(r.status, 404);
  close();
});

test('SSE streams events with originClientId', async () => {
  const { base, close } = await boot();
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/events`, { signal: ctrl.signal });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const waitFor = async (needle) => {
    while (!buf.includes(needle)) {
      const { value, done } = await reader.read();
      if (done) throw new Error('stream ended');
      buf += dec.decode(value);
    }
  };
  await waitFor('connected');
  await fetch(`${base}/api/tasks`, json('POST', { title: 'Live', status: 'todo' }, { 'X-Client-Id': 'c1' }));
  await waitFor('event: task.created');
  assert.match(buf, /"originClientId":"c1"/);
  ctrl.abort();
  close();
});

test('failure injection returns 500 but never on SSE', async () => {
  const { base, close } = await boot({ failRate: 1 });
  const r = await fetch(`${base}/api/board`);
  assert.equal(r.status, 500);
  const ctrl = new AbortController();
  const s = await fetch(`${base}/api/events`, { signal: ctrl.signal });
  assert.equal(s.status, 200);
  ctrl.abort();
  close();
});

test('rebalances a column when positions collapse', async () => {
  const { store, base, close } = await boot();
  const col = store.list().filter((t) => t.status === 'todo');
  const [a, b] = col;
  await fetch(`${base}/api/tasks/${b.id}`, json('PATCH', { position: a.position + 1e-9 }));
  const after = store.list().filter((t) => t.status === 'todo').sort((x, y) => x.position - y.position);
  for (let i = 1; i < after.length; i++) assert.ok(after[i].position - after[i - 1].position >= 1);
  close();
});

const admin = { 'X-Admin-Token': 'secret' };

test('admin endpoints require the password', async () => {
  const { base, close } = await boot();
  let r = await fetch(`${base}/api/admin/check`);
  assert.equal(r.status, 401);
  r = await fetch(`${base}/api/admin/check`, { headers: { 'X-Admin-Token': 'wrong' } });
  assert.equal(r.status, 401);
  r = await fetch(`${base}/api/admin/check`, { headers: admin });
  assert.equal(r.status, 200);
  r = await fetch(`${base}/api/assignees`, json('POST', { name: 'Zed' }));
  assert.equal(r.status, 401);
  close();
});

test('assignees: add, duplicate, validation on tasks, rename, remove', async () => {
  const { base, close, store } = await boot();
  const board = await (await fetch(`${base}/api/board`)).json();
  assert.ok(board.assignees.includes('Maya'));

  let r = await fetch(`${base}/api/assignees`, json('POST', { name: '  Zed  ' }, admin));
  assert.equal(r.status, 201);
  assert.ok((await r.json()).assignees.includes('Zed'));
  r = await fetch(`${base}/api/assignees`, json('POST', { name: 'zed' }, admin));
  assert.equal(r.status, 409); // case-insensitive duplicate

  // tasks can only use listed assignees; spelling is normalised
  r = await fetch(`${base}/api/tasks`, json('POST', { title: 'x', status: 'todo', assignee: 'Nobody' }));
  assert.equal(r.status, 400);
  r = await fetch(`${base}/api/tasks`, json('POST', { id: 't1', title: 'x', status: 'todo', assignee: 'ZED' }));
  assert.equal((await r.json()).assignee, 'Zed');

  // rename moves their tasks
  r = await fetch(`${base}/api/assignees/Zed`, json('PATCH', { name: 'Zeta' }, admin));
  assert.equal(r.status, 200);
  assert.equal(store.get('t1').assignee, 'Zeta');
  r = await fetch(`${base}/api/assignees/Zeta`, json('PATCH', { name: 'Maya' }, admin));
  assert.equal(r.status, 409);

  // remove unassigns their tasks
  r = await fetch(`${base}/api/assignees/Zeta`, { method: 'DELETE', headers: admin });
  assert.equal((await r.json()).unassigned, 1);
  assert.equal(store.get('t1').assignee, '');
  r = await fetch(`${base}/api/assignees/Zeta`, { method: 'DELETE', headers: admin });
  assert.equal(r.status, 404);
  close();
});

test('admin: clear column and reset', async () => {
  const { base, close, store } = await boot();
  let r = await fetch(`${base}/api/admin/clear-column`, json('POST', { status: 'done' }, admin));
  assert.ok((await r.json()).deleted > 0);
  assert.equal(store.list().filter((t) => t.status === 'done').length, 0);
  r = await fetch(`${base}/api/admin/clear-column`, json('POST', { status: 'nope' }, admin));
  assert.equal(r.status, 400);
  r = await fetch(`${base}/api/admin/reset`, json('POST', {}, admin));
  assert.equal(r.status, 200);
  assert.ok(store.list().some((t) => t.status === 'done'));
  assert.ok(store.listAssignees().length >= 4);
  close();
});
