import { useEffect, useRef, useState } from 'react';
import type { Column, NewTask, Priority, Status, Task, TaskPatch } from '../types';
import { newId } from '../api';

export type DrawerTarget = { kind: 'edit'; id: string } | { kind: 'create'; status: Status };

type Props = {
  target: DrawerTarget;
  tasks: Task[];
  columns: Column[];
  assignees: string[];
  onClose: () => void;
  onCreate: (t: NewTask) => void;
  onUpdate: (id: string, patch: TaskPatch) => void;
  onDelete: (id: string) => void;
};

export default function TaskDrawer(props: Props) {
  const { target, tasks, columns, assignees, onClose, onCreate, onUpdate, onDelete } = props;
  const task = target.kind === 'edit' ? tasks.find((t) => t.id === target.id) : undefined;

  // `draft` holds ONLY the fields the user has touched. Untouched fields keep following the live task,
  // so a remote edit to e.g. the priority shows up here without wiping what the user is typing in the title.
  const [draft, setDraft] = useState<TaskPatch>({});
  const openedAt = useRef<string | undefined>(task?.updatedAt);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft({});
    openedAt.current = task?.updatedAt;
    titleRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.kind === 'edit' ? target.id : `create-${target.status}`]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isCreate = target.kind === 'create';
  const base = {
    title: task?.title ?? '',
    description: task?.description ?? '',
    priority: (task?.priority ?? 'medium') as Priority,
    assignee: task?.assignee ?? '',
    status: (task?.status ?? (isCreate ? target.status : 'todo')) as Status,
  };
  const v = { ...base, ...draft };
  const set = <K extends keyof TaskPatch>(k: K, val: TaskPatch[K]) => setDraft((d) => ({ ...d, [k]: val }));
  const dirty = Object.keys(draft).length > 0;
  const changedElsewhere = !isCreate && task && openedAt.current && task.updatedAt !== openedAt.current;

  if (!isCreate && !task) {
    return (
      <Shell onClose={onClose} title="Task not found">
        <p className="muted">This task no longer exists. It may have been deleted by someone else.</p>
        <div className="drawer-actions"><button onClick={onClose}>Close</button></div>
      </Shell>
    );
  }

  const save = () => {
    if (!v.title.trim()) { titleRef.current?.focus(); return; }
    if (isCreate) {
      onCreate({ id: newId(), title: v.title.trim(), description: v.description, priority: v.priority, assignee: v.assignee, status: v.status });
    } else if (dirty) {
      const patch: TaskPatch = { ...draft };
      if (patch.title !== undefined) patch.title = patch.title.trim();
      onUpdate(task!.id, patch);
    }
    onClose();
  };

  return (
    <Shell onClose={onClose} title={isCreate ? 'New task' : 'Task details'}>
      {changedElsewhere && <div className="notice">Someone else updated this task. Fields you haven't edited were refreshed.</div>}
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label>Title
          <input ref={titleRef} value={v.title} maxLength={200} required onChange={(e) => set('title', e.target.value)} />
        </label>
        <label>Description
          <textarea rows={5} value={v.description} onChange={(e) => set('description', e.target.value)} />
        </label>
        <div className="row">
          <label>Priority
            <select value={v.priority} onChange={(e) => set('priority', e.target.value as Priority)}>
              <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
            </select>
          </label>
          <label>Status
            <select value={v.status} onChange={(e) => set('status', e.target.value as Status)}>
              {columns.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </label>
        </div>
        <label>Assignee
          <select value={v.assignee} onChange={(e) => set('assignee', e.target.value)}>
            <option value="">Unassigned</option>
            {assignees.map((a) => <option key={a} value={a}>{a}</option>)}
            {v.assignee && !assignees.includes(v.assignee) && <option value={v.assignee}>{v.assignee} (no longer listed)</option>}
          </select>
          <span className="hint">New people can only be added by an admin (<a href="/admin">admin panel</a>).</span>
        </label>
        <div className="drawer-actions">
          {!isCreate && (
            <button type="button" className="danger" onClick={() => { if (window.confirm('Delete this task?')) { onDelete(task!.id); onClose(); } }}>
              Delete
            </button>
          )}
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={!isCreate && !dirty}>{isCreate ? 'Create' : 'Save'}</button>
        </div>
      </form>
    </Shell>
  );
}

function Shell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <header className="drawer-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </header>
        {children}
      </aside>
    </div>
  );
}
