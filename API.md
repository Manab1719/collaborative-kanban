# API Reference

Base URL: `http://localhost:3001` (or your deployed URL). All endpoints are under `/api`, send and return JSON (except the SSE stream), and allow cross-origin requests.

## Conventions

| Item | Detail |
| --- | --- |
| Content type | `Content-Type: application/json` on requests with a body |
| `X-Client-Id` (optional header) | Any string identifying the calling client. Events caused by that request carry it back as `originClientId`, so a client can ignore its own echoes |
| `X-Admin-Token` (header) | The admin password. Required on all admin endpoints |
| Errors | Non-2xx responses have the body `{ "error": "message" }` |
| Body limit | 1 MB (`413` above that). Malformed JSON gives `400` |
| Simulated failures | With `FAIL_RATE` > 0 (default `0.1`), non-admin, non-SSE endpoints randomly return `500 {"error":"Simulated server failure, please retry"}` before doing any work, so a failed call never changes data. Admin endpoints and `/api/events` are never failed on purpose |

## Types

```ts
type Priority = "low" | "medium" | "high";
type Status   = "backlog" | "todo" | "in_progress" | "done";   // column order

type Task = {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  assignee: string;      // "" = unassigned; otherwise a name from the assignee list
  status: Status;
  position: number;      // order within the column, ascending (fractional values are normal)
  updatedAt: string;     // ISO 8601, set by the server on every change
};
```

---

## Board

### `GET /api/board`

Returns everything needed to render the board.

**200**
```json
{
  "columns": [
    { "id": "backlog", "title": "Backlog" },
    { "id": "todo", "title": "Todo" },
    { "id": "in_progress", "title": "In Progress" },
    { "id": "done", "title": "Done" }
  ],
  "tasks": [ /* Task[] ordered by status, then position */ ],
  "assignees": ["Asha", "Dev", "Maya", "Ravi"]
}
```

---

## Tasks

### `POST /api/tasks`

Creates a task.

| Field | Required | Rules |
| --- | --- | --- |
| `title` | yes | string, trimmed, 1-200 chars |
| `status` | yes | one of the four statuses |
| `description` | no | string, up to 5000 chars. Default `""` |
| `priority` | no | `low` / `medium` / `high`. Default `medium` |
| `assignee` | no | `""` or a name from the assignee list (case-insensitive, stored with the list's spelling). Default `""` |
| `position` | no | finite number. Default: end of the column |
| `id` | no | `[A-Za-z0-9_-]{1,64}`. Default: server-generated UUID |

**Responses**
- `201` the created `Task`
- `200` a task with that `id` already exists, and it is returned unchanged (makes retries safe)
- `400` validation error, e.g. `{"error":"invalid priority"}` or `{"error":"Unknown assignee. Ask an admin to add them first."}`

```bash
curl -X POST http://localhost:3001/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"title":"Write release notes","status":"todo","priority":"high","assignee":"Maya"}'
```

### `PATCH /api/tasks/:id`

Partial update. Send only the fields that changed: `title`, `description`, `priority`, `assignee`, `status`, `position` (same rules as above; `id` is ignored). Sending only different fields from different clients does not overwrite each other. For the same field, the last write wins.

- Changing `status` without `position` appends the task to the end of the new column.
- If positions in a column become too close together, the server renumbers that column and emits `task.updated` events for the affected tasks.

**Responses**
- `200` the updated `Task`
- `400` validation error
- `404` `{"error":"Task not found"}`

```bash
curl -X PATCH http://localhost:3001/api/tasks/TASK_ID \
  -H "Content-Type: application/json" \
  -d '{"status":"in_progress","position":1536}'
```

### `DELETE /api/tasks/:id`

**Responses**
- `200` `{ "id": "TASK_ID" }`
- `404` `{"error":"Task not found"}`

---

## Real-time events

### `GET /api/events`

A Server-Sent Events stream (`text/event-stream`). Open it with `new EventSource("/api/events")`.

Every message has an incrementing `id`, an `event` name and a JSON `data` payload. A comment line (`: ping`) is sent every 20 s as a heartbeat, and the stream suggests `retry: 2000`. Events are **not replayed** after a reconnect, so clients should call `GET /api/board` again when the stream reopens.

| Event | `data` | When |
| --- | --- | --- |
| `task.created` | `{ "task": Task, "originClientId": string \| null }` | A task was created |
| `task.updated` | `{ "task": Task, "originClientId": string \| null }` | A task changed. Also sent for admin renames and column renumbering (`originClientId` is `null`) |
| `task.deleted` | `{ "id": string, "originClientId": string \| null }` | A task was deleted (also by admin "clear column") |
| `assignee.changed` | `{ "assignees": string[], "originClientId": null }` | The assignee list changed |
| `board.reset` | `{ "originClientId": null }` | An admin reset the board; re-fetch `/api/board` |

`originClientId` is the `X-Client-Id` of the request that caused the event, or `null` for server-initiated changes.

```
id: 12
event: task.updated
data: {"task":{"id":"…","title":"…","status":"done","position":2048,"updatedAt":"2026-12-01T02:10:00.000Z", …},"originClientId":"c-3f2a"}
```

---

## Admin

All admin endpoints need the `X-Admin-Token` header. A missing or wrong token gives `401 {"error":"Admin password required"}`. The password is set with the `ADMIN_PASSWORD` environment variable (default `admin`).

Assignee names are trimmed, internal whitespace is collapsed, and they must be 1-50 characters. Names are unique case-insensitively, and `__none__` is reserved.

### `GET /api/admin/check`
Validates the token. **200** `{ "ok": true }` or **401**.

### `POST /api/assignees`
Body: `{ "name": "Zoe" }`
- `201` `{ "assignees": string[] }`
- `400` invalid name, `409` name already exists

### `PATCH /api/assignees/:name`
`:name` is the current name, URL-encoded. Body: `{ "name": "New Name" }`. Their tasks are updated to the new name.
- `200` `{ "assignees": string[], "updated": number }` (`updated` = tasks changed)
- `400` invalid name, `404` not found, `409` new name already exists

### `DELETE /api/assignees/:name`
Removes the assignee and sets `assignee` to `""` on all their tasks.
- `200` `{ "assignees": string[], "unassigned": number }`
- `404` not found

### `POST /api/admin/clear-column`
Body: `{ "status": "done" }`. Deletes every task in that column.
- `200` `{ "deleted": number }`
- `400` invalid status

### `POST /api/admin/reset`
Deletes all tasks and assignees and restores the sample data. Body: `{}`.
- `200` `{ "ok": true }`

```bash
curl -X POST http://localhost:3001/api/assignees \
  -H "Content-Type: application/json" -H "X-Admin-Token: admin" \
  -d '{"name":"Zoe"}'
```

---

## Other

- Any other `/api/*` path returns `404 {"error":"Not found"}`.
- Outside `/api`, the server serves the built frontend (`client/dist`) with a single-page-app fallback, so `/admin` works on refresh.
- PowerShell tip: for the `curl` examples use `curl.exe` and wrap the JSON in single quotes with doubled inner quotes, or use `Invoke-RestMethod`.
