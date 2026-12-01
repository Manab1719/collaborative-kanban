# Collaborative Kanban Board

React + TypeScript frontend, Node.js backend (plain `http`, no framework), SQLite via Node's built-in `node:sqlite`.
Four columns (Backlog, Todo, In Progress, Done); several browsers can edit the same board and see each other's changes live.

**Live demo:** https://collaborative-kanban-63ws.onrender.com/
(Free tier: the first load after inactivity can take up to a minute. Admin panel: `/admin`.

## Install and run

Requires **Node 22.5+** (for `node:sqlite`).

```bash
# development: two terminals
npm run install:all          # installs client deps (the server has none)
npm run dev:server           # API on http://localhost:3001
npm run dev:client           # UI on http://localhost:5173 (proxies /api to :3001)

# production: one process serves API + built UI
npm run build
npm start                    # http://localhost:3001
```

Tests: `npm test` (API, SSE, failure injection, and the optimistic-update state logic).

Environment variables (all optional):

| Var | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port |
| `FAIL_RATE` | `0.1` | Probability a non-SSE API call returns 500, to exercise rollback. `0` disables it |
| `LATENCY_MS` | `250` | Random artificial latency (up to N ms), so optimistic UI and rollback are visible |
| `ADMIN_PASSWORD` | `admin` | Password for the `/admin` page. **Change it** in any real deployment |
| `DB_FILE` | `server/data/kanban.db` | SQLite file (seeded with sample tasks when empty) |

Deploying (e.g. Render / Railway web service): build command `npm run build`, start command `npm start`, Node >= 22.5.
On hosts with an ephemeral disk the SQLite file resets on redeploy; attach a persistent disk and set `DB_FILE` to keep data.

## Why SQL

One entity with a fixed shape, ordered reads per column, and single-row atomic updates. SQLite gives constraints (`CHECK` on
priority/status), an index on `(status, position)`, and transactions for column rebalancing, with zero setup. A document store would add nothing here.

## Status

**Complete**
- Board fetch, create / edit / delete tasks; four fixed columns.
- Drag and drop between columns and reordering within a column (native HTML5 DnD); persisted as `status` + `position`.
- Title search + priority filter + assignee filter, combined with AND. Priority and assignee are **multi-select** (match any of the chosen values; "Unassigned" is an assignee option). URL: `?q=x&priority=high&priority=low&assignee=Maya&assignee=Dev`.
- **Admin panel at `/admin`** (password-protected via `X-Admin-Token`): add / rename / remove assignees, clear a column, reset the board. Regular users pick assignees from this managed list only (the server enforces it). Renaming updates the person's tasks; removing unassigns them. Changes reach open boards live.
- **Light / dark / system theme.** Defaults to the OS setting and follows it live; the toggle cycles System, Light, Dark and remembers the choice.
- Responsive layout: 4 columns on desktop, 2x2 on tablet, swipeable columns and a bottom-sheet drawer on phones. Touch devices get move-left/right buttons on cards, since native drag and drop doesn't work on touch.
- Detail drawer to view/edit title, description, priority, assignee, status; also used for creating tasks.
- Optimistic updates with rollback and error toasts.
- Real-time sync over Server-Sent Events, with automatic resync after a reconnect.
- Search and filters live in the URL (`?q=&priority=&assignee=`) and are restored on refresh and back/forward.
- API failure injection (`FAIL_RATE`).

**Not done / known limits**
- No user accounts; "users" are just browser tabs. Admin access is a single shared password (no rate limiting or sessions), which is fine for a demo but not for production.
- Drag and drop has no keyboard alternative beyond the status dropdown in the drawer.
- Failed requests are not retried automatically; the user sees the error and repeats the action.
- No pagination or virtualisation (fine for hundreds of tasks, not tens of thousands).
- `npm run build` (which type-checks) has not been run by the author of this code in the environment it was written in; the UI was bundled with esbuild and exercised in headless Chromium (filters, theme, admin, live sync, drag and drop, mobile layout), but that is not part of `npm test`.

## Optimistic updates and rollback

`client/src/boardState.ts` keeps two things:

- `confirmed`: what the server is known to have (initial fetch, SSE events, API responses);
- `ops`: local changes that were sent but not yet acknowledged (create / update-patch / delete).

The UI renders `derive(confirmed, ops)`: the confirmed tasks with every pending op applied on top. So a drag or edit shows
instantly (the op is added before the request is sent). On success, the server's response is merged into `confirmed` and the op
is removed in the **same** reducer step (no flicker). On failure, the op is simply removed and an error toast is shown;
the card snaps back to the latest confirmed state. Because rollback is "remove my op" rather than "restore a snapshot",
it never wipes out other pending edits or remote changes that arrived meanwhile.
Requests for the same task are chained so the server receives them in the order the user made them. Creates use client-generated ids
and the server treats a repeated POST with the same id as idempotent. A 404 on update/delete means someone else deleted the task:
the card is removed and the user is told.

## Real-time events without overwriting local changes

`GET /api/events` streams `task.created`, `task.updated` and `task.deleted`. Each event carries the id of the client that caused it (`X-Client-Id` header).

- A client ignores events caused by itself (its API response already covers them).
- Remote events are written only to `confirmed`. Pending local ops live in the separate overlay and are re-applied on top, so an incoming event
  cannot clobber an in-flight drag or edit. Non-conflicting fields from the remote change (e.g. its new title while I dragged the card) show up immediately.
- Stale or out-of-order data is dropped by comparing `updatedAt`.
- PATCH requests contain only the fields that changed, so two people editing different fields of the same task do not overwrite each other
  (for the same field, last write wins).
- The drawer keeps a draft of only the fields the user touched; untouched fields keep following live data, and a notice tells the user when the task changed elsewhere.
  If the open task is deleted remotely the drawer says so.
- After an SSE reconnect the board is re-fetched and merged the same way, to catch missed events.
- Positions are fractional (midpoint between neighbours), so a move changes one row. If a column gets too tight the server renumbers it and broadcasts the updates.

## Coding agents used

Claude (Anthropic).
