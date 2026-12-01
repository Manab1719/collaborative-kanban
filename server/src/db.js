import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export const COLUMNS = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'todo', title: 'Todo' },
  { id: 'in_progress', title: 'In Progress' },
  { id: 'done', title: 'Done' },
];
export const STATUSES = COLUMNS.map((c) => c.id);
export const PRIORITIES = ['low', 'medium', 'high'];
const STEP = 1024;

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS tasks (
      id          TEXT PRIMARY KEY,
      title       TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      priority    TEXT NOT NULL CHECK (priority IN ('low','medium','high')),
      assignee    TEXT NOT NULL DEFAULT '',
      status      TEXT NOT NULL CHECK (status IN ('backlog','todo','in_progress','done')),
      position    REAL NOT NULL,
      updatedAt   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_status_pos ON tasks(status, position);
    CREATE TABLE IF NOT EXISTS assignees (
      name TEXT PRIMARY KEY COLLATE NOCASE
    );
  `);
  return db;
}

export function createStore(db) {
  const q = {
    all: db.prepare('SELECT * FROM tasks ORDER BY status, position'),
    get: db.prepare('SELECT * FROM tasks WHERE id = ?'),
    maxPos: db.prepare('SELECT MAX(position) AS m FROM tasks WHERE status = ?'),
    insert: db.prepare(
      `INSERT INTO tasks (id,title,description,priority,assignee,status,position,updatedAt)
       VALUES (@id,@title,@description,@priority,@assignee,@status,@position,@updatedAt)`
    ),
    update: db.prepare(
      `UPDATE tasks SET title=@title, description=@description, priority=@priority,
         assignee=@assignee, status=@status, position=@position, updatedAt=@updatedAt WHERE id=@id`
    ),
    del: db.prepare('DELETE FROM tasks WHERE id = ?'),
    column: db.prepare('SELECT * FROM tasks WHERE status = ? ORDER BY position, id'),
    count: db.prepare('SELECT COUNT(*) AS n FROM tasks'),
    asgList: db.prepare('SELECT name FROM assignees ORDER BY name COLLATE NOCASE'),
    asgGet: db.prepare('SELECT name FROM assignees WHERE name = ?'),
    asgAdd: db.prepare('INSERT INTO assignees (name) VALUES (?)'),
    asgAddIgnore: db.prepare('INSERT OR IGNORE INTO assignees (name) VALUES (?)'),
    asgRename: db.prepare('UPDATE assignees SET name = ? WHERE name = ?'),
    asgDel: db.prepare('DELETE FROM assignees WHERE name = ?'),
    asgBackfill: db.prepare("INSERT OR IGNORE INTO assignees (name) SELECT DISTINCT assignee FROM tasks WHERE assignee <> ''"),
    asgCount: db.prepare('SELECT COUNT(*) AS n FROM assignees'),
    byAssignee: db.prepare('SELECT * FROM tasks WHERE assignee = ? COLLATE NOCASE'),
    setAssignee: db.prepare('UPDATE tasks SET assignee = ?, updatedAt = ? WHERE id = ?'),
    delColumn: db.prepare('SELECT id FROM tasks WHERE status = ?'),
    delAll: db.prepare('DELETE FROM tasks'),
    delAllAsg: db.prepare('DELETE FROM assignees'),
  };
  const tx = (fn) => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const now = () => new Date().toISOString();

  return {
    list: () => q.all.all(),
    get: (id) => q.get.get(id),
    count: () => q.count.get().n,

    create(input) {
      const status = input.status;
      const position =
        typeof input.position === 'number' ? input.position : (q.maxPos.get(status).m ?? 0) + STEP;
      const task = {
        id: input.id || randomUUID(),
        title: input.title,
        description: input.description ?? '',
        priority: input.priority ?? 'medium',
        assignee: input.assignee ?? '',
        status,
        position,
        updatedAt: now(),
      };
      q.insert.run(task);
      return task;
    },

    update(id, patch) {
      const cur = q.get.get(id);
      if (!cur) return null;
      const next = { ...cur, ...patch, id, updatedAt: now() };
      // moving column without an explicit position => append to the end
      if (patch.status && patch.status !== cur.status && typeof patch.position !== 'number') {
        next.position = (q.maxPos.get(patch.status).m ?? 0) + STEP;
      }
      q.update.run(next);
      return next;
    },

    remove(id) {
      return q.del.run(id).changes > 0;
    },

    /**
     * Fractional positions can collapse after many drops into the same gap.
     * If any two neighbours are too close, renumber the column and return changed tasks.
     */
    rebalanceIfNeeded(status) {
      const rows = q.column.all(status);
      let tight = false;
      for (let i = 1; i < rows.length; i++) {
        if (rows[i].position - rows[i - 1].position < 1e-6) { tight = true; break; }
      }
      if (!tight) return [];
      const ts = now();
      const changed = [];
      db.exec('BEGIN');
      try {
        rows.forEach((r, i) => {
          const next = { ...r, position: (i + 1) * STEP, updatedAt: ts };
          q.update.run(next);
          changed.push(next);
        });
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return changed;
    },

    // ---- assignees (managed by admins) ----
    listAssignees: () => q.asgList.all().map((r) => r.name),
    /** Returns the stored spelling of an assignee (case-insensitive lookup) or null. */
    canonicalAssignee: (name) => q.asgGet.get(name)?.name ?? null,
    addAssignee(name) {
      if (q.asgGet.get(name)) return false;
      q.asgAdd.run(name);
      return true;
    },
    /** -> { status: 'ok', changed: Task[] } | { status: 'missing' } | { status: 'conflict' } */
    renameAssignee(oldName, newName) {
      const cur = q.asgGet.get(oldName);
      if (!cur) return { status: 'missing' };
      const clash = q.asgGet.get(newName);
      if (clash && clash.name.toLowerCase() !== cur.name.toLowerCase()) return { status: 'conflict' };
      return tx(() => {
        const ts = now();
        const rows = q.byAssignee.all(cur.name);
        q.asgRename.run(newName, cur.name);
        for (const r of rows) q.setAssignee.run(newName, ts, r.id);
        return { status: 'ok', changed: rows.map((r) => ({ ...r, assignee: newName, updatedAt: ts })) };
      });
    },
    /** Deleting an assignee unassigns their tasks. */
    removeAssignee(name) {
      const cur = q.asgGet.get(name);
      if (!cur) return null;
      return tx(() => {
        const ts = now();
        const rows = q.byAssignee.all(cur.name);
        for (const r of rows) q.setAssignee.run('', ts, r.id);
        q.asgDel.run(cur.name);
        return rows.map((r) => ({ ...r, assignee: '', updatedAt: ts }));
      });
    },

    // ---- admin bulk actions ----
    clearColumn(status) {
      const ids = q.delColumn.all(status).map((r) => r.id);
      tx(() => { for (const id of ids) q.del.run(id); });
      return ids;
    },
    reset() {
      tx(() => { q.delAll.run(); q.delAllAsg.run(); });
      this.seedIfEmpty();
    },

    seedIfEmpty() {
      q.asgBackfill.run(); // migrate assignees from tasks of older databases
      if (q.count.get().n > 0) {
        return;
      }
      for (const n of ['Asha', 'Dev', 'Maya', 'Ravi']) q.asgAddIgnore.run(n);
      const seed = [
        ['backlog', 'Research competitor boards', 'Look at Trello, Linear and Jira for UX ideas.', 'low', 'Asha'],
        ['backlog', 'Define notification rules', 'Decide when users get emailed about changes.', 'medium', 'Ravi'],
        ['todo', 'Design login screen', 'Wireframes for email + SSO.', 'high', 'Maya'],
        ['todo', 'Set up CI pipeline', 'Lint, test and build on every PR.', 'medium', 'Ravi'],
        ['todo', 'Write API docs', 'Document every endpoint with examples.', 'low', 'Asha'],
        ['in_progress', 'Implement drag and drop', 'Cards move between columns and persist.', 'high', 'Maya'],
        ['in_progress', 'Fix pagination bug', 'Off-by-one on the last page.', 'medium', 'Dev'],
        ['done', 'Create project repo', 'Monorepo with client and server.', 'low', 'Dev'],
        ['done', 'Pick tech stack', 'React, TypeScript, Node, SQLite.', 'medium', 'Asha'],
      ];
      const counters = {};
      for (const [status, title, description, priority, assignee] of seed) {
        counters[status] = (counters[status] ?? 0) + 1;
        q.insert.run({
          id: randomUUID(), title, description, priority, assignee, status,
          position: counters[status] * STEP, updatedAt: now(),
        });
      }
    },
  };
}
