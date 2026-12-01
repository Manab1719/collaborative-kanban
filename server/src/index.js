import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { openDb, createStore } from './db.js';
import { createApp } from './app.js';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
// Probability that any non-SSE API call fails with a 500 (to exercise rollback). Set FAIL_RATE=0 to disable.
const FAIL_RATE = Number(process.env.FAIL_RATE ?? 0.1);
const LATENCY_MS = Number(process.env.LATENCY_MS ?? 250);
// Password for /admin. Change it in any real deployment: ADMIN_PASSWORD=... npm start
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'admin';
if (!process.env.ADMIN_PASSWORD) console.warn('WARNING: using the default admin password "admin". Set ADMIN_PASSWORD.');
const DB_FILE = process.env.DB_FILE ?? join(here, '..', 'data', 'kanban.db');
const distDir = join(here, '..', '..', 'client', 'dist');

const store = createStore(openDb(DB_FILE));
store.seedIfEmpty();

const { server } = createApp({
  store,
  failRate: FAIL_RATE,
  latencyMs: LATENCY_MS,
  adminPassword: ADMIN_PASSWORD,
  staticDir: existsSync(distDir) ? distDir : null,
});

server.listen(PORT, () => {
  console.log(`Kanban server on :${PORT} (failRate=${FAIL_RATE}, latency<=${LATENCY_MS}ms, db=${DB_FILE})`);
});
