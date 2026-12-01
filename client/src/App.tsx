import { useMemo, useState } from 'react';
import Column from './components/Column';
import Filters from './components/Filters';
import TaskDrawer, { type DrawerTarget } from './components/TaskDrawer';
import ThemeToggle from './components/ThemeToggle';
import { positionAt } from './boardState';
import { useBoard } from './useBoard';
import { UNASSIGNED, useFilters } from './useFilters';
import type { Status, Task } from './types';

export default function App() {
  const board = useBoard();
  const [filters, setFilters] = useFilters();
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<{ status: Status; index: number } | null>(null);

  // Assignee choices for the filter: the managed list, plus anyone still on a task, plus anything restored from the URL.
  const assigneeOptions = useMemo(() => {
    const set = new Set<string>(board.assignees);
    for (const t of board.tasks) if (t.assignee.trim()) set.add(t.assignee.trim());
    for (const a of filters.assignees) if (a !== UNASSIGNED) set.add(a);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [board.assignees, board.tasks, filters.assignees]);

  // Search AND priority (any of the chosen) AND assignee (any of the chosen).
  const visibleByColumn = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    const map: Record<string, Task[]> = {};
    for (const c of board.columns) map[c.id] = [];
    for (const t of board.tasks) {
      if (q && !t.title.toLowerCase().includes(q)) continue;
      if (filters.priorities.length && !filters.priorities.includes(t.priority)) continue;
      if (filters.assignees.length) {
        const a = t.assignee.trim();
        const ok = a ? filters.assignees.includes(a) : filters.assignees.includes(UNASSIGNED);
        if (!ok) continue;
      }
      (map[t.status] ??= []).push(t);
    }
    for (const k of Object.keys(map)) map[k].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    return map;
  }, [board.tasks, board.columns, filters]);

  const totals = useMemo(() => {
    const m: Record<string, number> = {};
    for (const t of board.tasks) m[t.status] = (m[t.status] ?? 0) + 1;
    return m;
  }, [board.tasks]);

  const endDrag = () => { setDragId(null); setOver(null); };

  const drop = (status: Status, index: number) => {
    const id = dragId;
    endDrag();
    if (!id) return;
    const task = board.tasks.find((t) => t.id === id);
    if (!task) return;
    const siblings = (visibleByColumn[status] ?? []).filter((t) => t.id !== id);
    if (task.status === status) {
      const currentIndex = siblings.filter((t) => t.position < task.position).length;
      if (currentIndex === index) return; // dropped where it already is
    }
    board.updateTask(id, { status, position: positionAt(siblings, index) });
  };

  if (board.loading) return <div className="center">Loading board…</div>;
  if (board.loadError && board.tasks.length === 0) {
    return (
      <div className="center">
        <p>Could not load the board: {board.loadError}</p>
        <button className="primary" onClick={board.reload}>Retry</button>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-main">
          <h1><span className="logo" aria-hidden>▦</span> Kanban</h1>
          <span className="spacer" />
          <span className={`live ${board.live ? 'on' : 'off'}`} title={board.live ? 'Receiving live updates' : 'Reconnecting…'}>
            <i /> <span className="hide-sm">{board.live ? 'Live' : 'Reconnecting…'}</span>
          </span>
          <ThemeToggle />
          <a className="btn-ghost" href="/admin" title="Admin panel">⚙<span className="hide-sm"> Admin</span></a>
          <button className="primary" onClick={() => setDrawer({ kind: 'create', status: 'todo' })}>
            + <span className="hide-sm">New task</span>
          </button>
        </div>
        <Filters filters={filters} assigneeOptions={assigneeOptions} onChange={setFilters} />
      </header>

      <main className="board">
        {board.columns.map((c, i) => (
          <Column
            key={c.id}
            column={c}
            tasks={visibleByColumn[c.id] ?? []}
            totalCount={totals[c.id] ?? 0}
            dragId={dragId}
            overIndex={over && over.status === c.id ? over.index : null}
            prevStatus={board.columns[i - 1]?.id}
            nextStatus={board.columns[i + 1]?.id}
            onHover={(status, index) => setOver((o) => (o && o.status === status && o.index === index ? o : { status, index }))}
            onDropHere={drop}
            onOpen={(id) => setDrawer({ kind: 'edit', id })}
            onAdd={(status) => setDrawer({ kind: 'create', status })}
            onMove={(id, status) => board.updateTask(id, { status })}
            onDragStart={setDragId}
            onDragEnd={endDrag}
          />
        ))}
      </main>

      {drawer && (
        <TaskDrawer
          target={drawer}
          tasks={board.tasks}
          columns={board.columns}
          assignees={board.assignees}
          onClose={() => setDrawer(null)}
          onCreate={board.createTask}
          onUpdate={board.updateTask}
          onDelete={board.deleteTask}
        />
      )}

      <div className="toasts" aria-live="polite">
        {board.toasts.map((t) => (
          <div key={t.id} className="toast" role="alert" onClick={() => board.dismissToast(t.id)}>{t.message}</div>
        ))}
      </div>
    </div>
  );
}
