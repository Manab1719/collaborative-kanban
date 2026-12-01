import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { api, ApiError, CLIENT_ID } from './api';
import { deriveTasks, initialState, reducer, type Op } from './boardState';
import type { Column, NewTask, Status, Task, TaskPatch } from './types';

export type Toast = { id: number; message: string };
const DEFAULT_COLUMNS: Column[] = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'todo', title: 'Todo' },
  { id: 'in_progress', title: 'In Progress' },
  { id: 'done', title: 'Done' },
];

let opCounter = 0;
let toastCounter = 0;

export function useBoard() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [columns, setColumns] = useState<Column[]>(DEFAULT_COLUMNS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [assignees, setAssignees] = useState<string[]>([]);
  const [live, setLive] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const tasks = useMemo(() => deriveTasks(state), [state]);
  const tasksRef = useRef<Task[]>(tasks);
  tasksRef.current = tasks;
  // Requests for the same task run one after another so the server sees them in the order the user made them.
  const chains = useRef(new Map<string, Promise<void>>());

  const toast = useCallback((message: string) => {
    const id = ++toastCounter;
    setToasts((t) => [...t, { id, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const load = useCallback(async (silent = false) => {
    try {
      const board = await api.getBoard();
      setColumns(board.columns);
      setAssignees(board.assignees ?? []);
      dispatch({ type: 'snapshot', tasks: board.tasks });
      setLoadError(null);
    } catch (e) {
      if (!silent) setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // ---- Real-time: SSE -> confirmed state only (never touches pending local ops) ----
  useEffect(() => {
    const es = new EventSource('/api/events');
    let opened = false;
    es.onopen = () => {
      setLive(true);
      // After a reconnect we may have missed events: resync quietly.
      if (opened) load(true);
      opened = true;
    };
    es.onerror = () => setLive(false);
    const parse = (e: MessageEvent) => JSON.parse(e.data) as { task?: Task; id?: string; originClientId: string | null };
    const onUpsert = (e: Event) => {
      const d = parse(e as MessageEvent);
      if (d.originClientId === CLIENT_ID || !d.task) return; // our own change; the API response already covers it
      dispatch({ type: 'remoteUpsert', task: d.task });
    };
    es.addEventListener('task.created', onUpsert);
    es.addEventListener('task.updated', onUpsert); // includes server-initiated rebalances (no origin)
    es.addEventListener('assignee.changed', (e) => {
      const d = JSON.parse((e as MessageEvent).data) as { assignees: string[] };
      setAssignees(d.assignees);
    });
    es.addEventListener('board.reset', () => load(true));
    es.addEventListener('task.deleted', (e) => {
      const d = parse(e as MessageEvent);
      if (d.originClientId === CLIENT_ID || !d.id) return;
      dispatch({ type: 'remoteDelete', id: d.id });
    });
    return () => es.close();
  }, [load]);

  // ---- Optimistic mutation runner ----
  const run = useCallback(
    (op: Op, taskId: string, call: () => Promise<Task | { id: string }>, failMessage: string) => {
      dispatch({ type: 'opStart', op });
      const prev = chains.current.get(taskId) ?? Promise.resolve();
      const next = prev.then(async () => {
        try {
          const result = await call();
          if (op.kind === 'delete') dispatch({ type: 'opSuccess', opId: op.opId, deletedId: taskId });
          else dispatch({ type: 'opSuccess', opId: op.opId, task: result as Task });
        } catch (e) {
          const status = e instanceof ApiError ? e.status : 0;
          if (status === 404 && op.kind === 'delete') {
            dispatch({ type: 'opSuccess', opId: op.opId, deletedId: taskId }); // already gone, goal reached
          } else if (status === 404) {
            dispatch({ type: 'opFail', opId: op.opId });
            dispatch({ type: 'remoteDelete', id: taskId });
            toast('That task was deleted by someone else.');
          } else {
            dispatch({ type: 'opFail', opId: op.opId }); // rollback = drop the overlay
            toast(`${failMessage}: ${(e as Error).message}`);
          }
        } finally {
          if (chains.current.get(taskId) === next) chains.current.delete(taskId);
        }
      });
      chains.current.set(taskId, next);
    },
    [toast]
  );

  const endPosition = (status: Status, excludeId?: string) => {
    const col = tasksRef.current.filter((t) => t.status === status && t.id !== excludeId);
    return col.length ? Math.max(...col.map((t) => t.position)) + 1024 : 1024;
  };

  const createTask = useCallback(
    (input: NewTask) => {
      const task: Task = {
        title: input.title,
        description: input.description ?? '',
        priority: input.priority ?? 'medium',
        assignee: input.assignee ?? '',
        status: input.status,
        id: input.id,
        position: input.position ?? endPosition(input.status),
        updatedAt: new Date().toISOString(),
      };
      const payload: NewTask = { ...task };
      run({ opId: `op${++opCounter}`, kind: 'create', task }, task.id, () => api.createTask(payload), 'Could not create task');
    },
    [run]
  );

  const updateTask = useCallback(
    (id: string, patch: TaskPatch) => {
      const cur = tasksRef.current.find((t) => t.id === id);
      if (!cur) return;
      const p: TaskPatch = { ...patch };
      for (const k of Object.keys(p) as (keyof TaskPatch)[]) if (p[k] === cur[k]) delete p[k];
      if (p.status && p.status !== cur.status && p.position === undefined) p.position = endPosition(p.status, id);
      if (Object.keys(p).length === 0) return;
      run({ opId: `op${++opCounter}`, kind: 'update', id, patch: p }, id, () => api.updateTask(id, p), 'Could not save changes');
    },
    [run]
  );

  const deleteTask = useCallback(
    (id: string) => {
      run({ opId: `op${++opCounter}`, kind: 'delete', id }, id, () => api.deleteTask(id), 'Could not delete task');
    },
    [run]
  );

  return { columns, tasks, assignees, setAssignees, loading, loadError, reload: () => load(), live, toasts, dismissToast, createTask, updateTask, deleteTask };
}
