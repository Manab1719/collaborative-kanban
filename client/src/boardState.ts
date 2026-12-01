import type { Task, TaskPatch } from './types.ts';

/**
 * Optimistic-overlay model.
 *
 *   confirmed : the last state we know the SERVER has (initial fetch, SSE events, API responses)
 *   ops       : local changes that have been sent but not yet acknowledged
 *   view      : derive(confirmed, ops)  -> what the UI renders
 *
 * Remote events only ever touch `confirmed`; local edits only ever live in `ops`.
 * Because the view re-applies the pending ops on top of whatever `confirmed` currently is,
 * a remote event can never overwrite an in-flight local change, and rolling back a failed
 * request is just removing its op (the view falls back to the latest confirmed state,
 * including any remote changes that arrived in the meantime).
 */
export type Op =
  | { opId: string; kind: 'create'; task: Task }
  | { opId: string; kind: 'update'; id: string; patch: TaskPatch }
  | { opId: string; kind: 'delete'; id: string };

export type BoardState = {
  confirmed: Record<string, Task>;
  ops: Op[];
};

export type Action =
  | { type: 'snapshot'; tasks: Task[] }
  | { type: 'remoteUpsert'; task: Task }
  | { type: 'remoteDelete'; id: string }
  | { type: 'opStart'; op: Op }
  | { type: 'opSuccess'; opId: string; task?: Task; deletedId?: string }
  | { type: 'opFail'; opId: string };

export const initialState: BoardState = { confirmed: {}, ops: [] };

function upsert(confirmed: Record<string, Task>, task: Task): Record<string, Task> {
  const cur = confirmed[task.id];
  // Ignore stale/out-of-order data. Equal timestamps are accepted so the call is idempotent.
  if (cur && cur.updatedAt > task.updatedAt) return confirmed;
  return { ...confirmed, [task.id]: task };
}

export function reducer(state: BoardState, action: Action): BoardState {
  switch (action.type) {
    case 'snapshot': {
      // Merge rather than replace: keep newer local-confirmed data, drop tasks the server no longer has.
      const next: Record<string, Task> = {};
      for (const t of action.tasks) {
        const cur = state.confirmed[t.id];
        next[t.id] = cur && cur.updatedAt > t.updatedAt ? cur : t;
      }
      return { ...state, confirmed: next };
    }
    case 'remoteUpsert':
      return { ...state, confirmed: upsert(state.confirmed, action.task) };
    case 'remoteDelete': {
      if (!(action.id in state.confirmed)) return state;
      const { [action.id]: _gone, ...rest } = state.confirmed;
      return { ...state, confirmed: rest };
    }
    case 'opStart':
      return { ...state, ops: [...state.ops, action.op] };
    case 'opSuccess': {
      let confirmed = state.confirmed;
      if (action.task) confirmed = upsert(confirmed, action.task);
      if (action.deletedId && action.deletedId in confirmed) {
        const { [action.deletedId]: _gone, ...rest } = confirmed;
        confirmed = rest;
      }
      // Confirmed data and op removal happen in ONE transition => no flicker between the two.
      return { confirmed, ops: state.ops.filter((o) => o.opId !== action.opId) };
    }
    case 'opFail':
      return { ...state, ops: state.ops.filter((o) => o.opId !== action.opId) };
  }
}

/** The tasks the UI should show: server truth + pending local changes. */
export function deriveTasks(state: BoardState): Task[] {
  const map = new Map<string, Task>(Object.entries(state.confirmed));
  for (const op of state.ops) {
    if (op.kind === 'create') {
      if (!map.has(op.task.id)) map.set(op.task.id, op.task);
    } else if (op.kind === 'update') {
      const t = map.get(op.id);
      if (t) map.set(op.id, { ...t, ...op.patch });
    } else {
      map.delete(op.id);
    }
  }
  return [...map.values()];
}

export function hasPendingOp(state: BoardState, id: string): boolean {
  return state.ops.some((o) => (o.kind === 'create' ? o.task.id === id : o.id === id));
}

/** Position for a card dropped at `index` among `siblings` (already sorted, dragged card excluded). */
export function positionAt(siblings: Pick<Task, 'position'>[], index: number): number {
  const prev = siblings[index - 1]?.position;
  const next = siblings[index]?.position;
  if (prev === undefined && next === undefined) return 1024;
  if (prev === undefined) return next! - 1024;
  if (next === undefined) return prev + 1024;
  return (prev + next) / 2;
}
