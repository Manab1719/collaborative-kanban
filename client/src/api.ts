import type { Column, NewTask, Task, TaskPatch } from './types';

export const CLIENT_ID: string =
  globalThis.crypto && 'randomUUID' in globalThis.crypto
    ? globalThis.crypto.randomUUID()
    : `c-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

export const newId = (): string =>
  globalThis.crypto && 'randomUUID' in globalThis.crypto
    ? globalThis.crypto.randomUUID()
    : `t-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TOKEN_KEY = 'kanban-admin-token';
export const adminToken = {
  get(): string {
    try { return sessionStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
  },
  set(v: string) {
    try { if (v) sessionStorage.setItem(TOKEN_KEY, v); else sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
  },
};

async function request<T>(method: string, url: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': CLIENT_ID, ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Network error');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  getBoard: () => request<{ columns: Column[]; tasks: Task[]; assignees: string[] }>('GET', '/api/board'),
  createTask: (t: NewTask) => request<Task>('POST', '/api/tasks', t),
  updateTask: (id: string, patch: TaskPatch) => request<Task>('PATCH', `/api/tasks/${id}`, patch),
  deleteTask: (id: string) => request<{ id: string }>('DELETE', `/api/tasks/${id}`),

  // ---- admin (password sent as X-Admin-Token) ----
  adminCheck: (token: string) => request<{ ok: true }>('GET', '/api/admin/check', undefined, { 'X-Admin-Token': token }),
  addAssignee: (name: string) =>
    request<{ assignees: string[] }>('POST', '/api/assignees', { name }, { 'X-Admin-Token': adminToken.get() }),
  renameAssignee: (from: string, to: string) =>
    request<{ assignees: string[]; updated: number }>('PATCH', `/api/assignees/${encodeURIComponent(from)}`, { name: to }, { 'X-Admin-Token': adminToken.get() }),
  removeAssignee: (name: string) =>
    request<{ assignees: string[]; unassigned: number }>('DELETE', `/api/assignees/${encodeURIComponent(name)}`, undefined, { 'X-Admin-Token': adminToken.get() }),
  clearColumn: (status: string) =>
    request<{ deleted: number }>('POST', '/api/admin/clear-column', { status }, { 'X-Admin-Token': adminToken.get() }),
  resetBoard: () => request<{ ok: true }>('POST', '/api/admin/reset', {}, { 'X-Admin-Token': adminToken.get() }),
};
