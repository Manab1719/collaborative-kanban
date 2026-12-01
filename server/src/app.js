import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { COLUMNS, STATUSES, PRIORITIES } from './db.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon',
  '.png': 'image/png', '.map': 'application/json',
};

/** Validates a create/patch body. Returns { value } or { error }. */
function validate(body, { partial }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Body must be a JSON object' };
  const out = {};
  const str = (k, { required = false, max = 5000 } = {}) => {
    if (body[k] === undefined) return required && !partial ? `${k} is required` : null;
    if (typeof body[k] !== 'string') return `${k} must be a string`;
    if (body[k].length > max) return `${k} is too long`;
    out[k] = body[k];
    return null;
  };
  const errs = [
    str('title', { required: true, max: 200 }),
    str('description'),
    str('assignee', { max: 100 }),
  ];
  if (typeof out.title === 'string') {
    out.title = out.title.trim();
    if (!out.title) errs.push('title must not be empty');
  }
  if (body.priority !== undefined) {
    if (!PRIORITIES.includes(body.priority)) errs.push('invalid priority');
    else out.priority = body.priority;
  }
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) errs.push('invalid status');
    else out.status = body.status;
  } else if (!partial) errs.push('status is required');
  if (body.position !== undefined) {
    if (typeof body.position !== 'number' || !Number.isFinite(body.position)) errs.push('position must be a finite number');
    else out.position = body.position;
  }
  if (!partial && body.id !== undefined) {
    if (typeof body.id !== 'string' || !/^[\w-]{1,64}$/.test(body.id)) errs.push('invalid id');
    else out.id = body.id;
  }
  const error = errs.find(Boolean);
  return error ? { error } : { value: out };
}

const sha = (v) => createHash('sha256').update(String(v)).digest();

export function createApp({ store, failRate = 0, latencyMs = 0, staticDir = null, adminPassword = '' }) {
  const clients = new Set(); // SSE responses
  let eventSeq = 0;

  function broadcast(type, payload, originClientId) {
    const data = JSON.stringify({ ...payload, originClientId: originClientId ?? null });
    const msg = `id: ${++eventSeq}\nevent: ${type}\ndata: ${data}\n\n`;
    for (const res of clients) res.write(msg);
  }

  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };

  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 1_000_000) throw Object.assign(new Error('Payload too large'), { status: 413 });
      chunks.push(c);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString() || 'null'); }
    catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
  }

  const isAdmin = (req) =>
    !!adminPassword && timingSafeEqual(sha(req.headers['x-admin-token'] ?? ''), sha(adminPassword));

  const parseName = (v) => {
    if (typeof v !== 'string') return { error: 'name must be a string' };
    const name = v.trim().replace(/\s+/g, ' ');
    if (!name) return { error: 'name must not be empty' };
    if (name.length > 50) return { error: 'name is too long (max 50)' };
    if (name === '__none__') return { error: 'reserved name' };
    return { name };
  };

  /** Applies the canonical (stored) spelling of an assignee, or returns an error message. */
  const checkAssignee = (value) => {
    if (value.assignee === undefined) return null;
    value.assignee = value.assignee.trim();
    if (value.assignee === '') return null;
    const canon = store.canonicalAssignee(value.assignee);
    if (!canon) return 'Unknown assignee. Ask an admin to add them first.';
    value.assignee = canon;
    return null;
  };

  async function handleAdmin(req, res, path) {
    if (!isAdmin(req)) return send(res, 401, { error: 'Admin password required' });
    const origin = req.headers['x-client-id'] || null;
    const announce = () => broadcast('assignee.changed', { assignees: store.listAssignees() }, null);

    if (req.method === 'GET' && path === '/api/admin/check') return send(res, 200, { ok: true });

    if (req.method === 'POST' && path === '/api/assignees') {
      const { name, error } = parseName((await readJson(req))?.name);
      if (error) return send(res, 400, { error });
      if (!store.addAssignee(name)) return send(res, 409, { error: `"${name}" already exists` });
      announce();
      return send(res, 201, { assignees: store.listAssignees() });
    }

    const m = path.match(/^\/api\/assignees\/(.+)$/);
    if (m) {
      const current = decodeURIComponent(m[1]);
      if (req.method === 'PATCH') {
        const { name, error } = parseName((await readJson(req))?.name);
        if (error) return send(res, 400, { error });
        const r = store.renameAssignee(current, name);
        if (r.status === 'missing') return send(res, 404, { error: 'Assignee not found' });
        if (r.status === 'conflict') return send(res, 409, { error: `"${name}" already exists` });
        for (const t of r.changed) broadcast('task.updated', { task: t }, null);
        announce();
        return send(res, 200, { assignees: store.listAssignees(), updated: r.changed.length });
      }
      if (req.method === 'DELETE') {
        const changed = store.removeAssignee(current);
        if (!changed) return send(res, 404, { error: 'Assignee not found' });
        for (const t of changed) broadcast('task.updated', { task: t }, null);
        announce();
        return send(res, 200, { assignees: store.listAssignees(), unassigned: changed.length });
      }
    }

    if (req.method === 'POST' && path === '/api/admin/clear-column') {
      const status = (await readJson(req))?.status;
      if (!STATUSES.includes(status)) return send(res, 400, { error: 'invalid status' });
      const ids = store.clearColumn(status);
      for (const id of ids) broadcast('task.deleted', { id }, null);
      return send(res, 200, { deleted: ids.length });
    }

    if (req.method === 'POST' && path === '/api/admin/reset') {
      store.reset();
      broadcast('board.reset', {}, null);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Not found' });
  }

  async function handleApi(req, res, url) {
    const origin = req.headers['x-client-id'] || null;
    const path = url.pathname;

    // SSE is never failed on purpose; EventSource handles reconnects on its own.
    if (req.method === 'GET' && path === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 2000\n\n: connected\n\n');
      clients.add(res);
      const hb = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(hb); clients.delete(res); });
      return;
    }

    // Admin tooling is exempt from artificial latency/failures.
    if (path.startsWith('/api/admin/') || path.startsWith('/api/assignees')) return handleAdmin(req, res, path);

    if (latencyMs) await new Promise((r) => setTimeout(r, Math.random() * latencyMs));
    if (failRate > 0 && Math.random() < failRate) {
      return send(res, 500, { error: 'Simulated server failure, please retry' });
    }

    if (req.method === 'GET' && path === '/api/board') {
      return send(res, 200, { columns: COLUMNS, tasks: store.list(), assignees: store.listAssignees() });
    }

    if (req.method === 'POST' && path === '/api/tasks') {
      const { value, error } = validate(await readJson(req), { partial: false });
      if (error) return send(res, 400, { error });
      const asgErr = checkAssignee(value);
      if (asgErr) return send(res, 400, { error: asgErr });
      // Idempotent create: a retried POST with the same client-generated id returns the existing task.
      const existing = value.id && store.get(value.id);
      if (existing) return send(res, 200, existing);
      const task = store.create(value);
      broadcast('task.created', { task }, origin);
      for (const t of store.rebalanceIfNeeded(task.status)) broadcast('task.updated', { task: t }, null);
      return send(res, 201, store.get(task.id));
    }

    const m = path.match(/^\/api\/tasks\/([\w-]+)$/);
    if (m && req.method === 'PATCH') {
      const { value, error } = validate(await readJson(req), { partial: true });
      if (error) return send(res, 400, { error });
      delete value.id;
      const asgErr = checkAssignee(value);
      if (asgErr) return send(res, 400, { error: asgErr });
      const before = store.get(m[1]);
      const task = store.update(m[1], value);
      if (!task) return send(res, 404, { error: 'Task not found' });
      broadcast('task.updated', { task }, origin);
      const cols = new Set([task.status, before.status]);
      for (const s of cols) for (const t of store.rebalanceIfNeeded(s)) broadcast('task.updated', { task: t }, null);
      return send(res, 200, store.get(task.id));
    }
    if (m && req.method === 'DELETE') {
      if (!store.remove(m[1])) return send(res, 404, { error: 'Task not found' });
      broadcast('task.deleted', { id: m[1] }, origin);
      return send(res, 200, { id: m[1] });
    }

    return send(res, 404, { error: 'Not found' });
  }

  async function serveStatic(req, res, url) {
    if (!staticDir) return send(res, 404, { error: 'Not found' });
    let rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (rel.includes('..')) return send(res, 400, { error: 'Bad path' });
    let file = join(staticDir, rel);
    try {
      if (!(await stat(file)).isFile()) throw new Error();
    } catch {
      file = join(staticDir, 'index.html'); // SPA fallback
    }
    try {
      const buf = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(buf);
    } catch {
      send(res, 404, { error: 'Not found' });
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Client-Id,X-Admin-Token');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    try {
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await serveStatic(req, res, url);
    } catch (e) {
      if (!res.headersSent) send(res, e.status || 500, { error: e.message || 'Internal error' });
      else res.end();
    }
  });

  return { server, broadcast, clientCount: () => clients.size, closeAll: () => { for (const r of clients) r.end(); } };
}
