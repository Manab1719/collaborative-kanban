import { useEffect, useMemo, useState, type FormEvent } from 'react';
import ThemeToggle from './components/ThemeToggle';
import Avatar from './components/Avatar';
import { adminToken, api, ApiError } from './api';
import { useBoard } from './useBoard';

type Msg = { kind: 'ok' | 'err'; text: string } | null;

export default function Admin() {
  const [authed, setAuthed] = useState<boolean | null>(adminToken.get() ? null : false);
  const [loginError, setLoginError] = useState('');

  // Validate a token saved from an earlier visit in this tab.
  useEffect(() => {
    const t = adminToken.get();
    if (!t) return;
    api.adminCheck(t).then(() => setAuthed(true)).catch(() => { adminToken.set(''); setAuthed(false); });
  }, []);

  const login = async (password: string) => {
    setLoginError('');
    try {
      await api.adminCheck(password);
      adminToken.set(password);
      setAuthed(true);
    } catch (e) {
      setLoginError(e instanceof ApiError && e.status === 401 ? 'Wrong password.' : (e as Error).message);
    }
  };
  const logout = () => { adminToken.set(''); setAuthed(false); };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-main">
          <h1><span className="logo" aria-hidden>⚙</span> Admin</h1>
          <span className="spacer" />
          <ThemeToggle />
          {authed && <button className="btn-ghost" onClick={logout}>Log out</button>}
          <a className="btn-ghost" href="/">← <span className="hide-sm">Back to board</span></a>
        </div>
      </header>
      {authed === null && <div className="center">Checking access…</div>}
      {authed === false && <Login onLogin={login} error={loginError} />}
      {authed && <Panel onUnauthorized={logout} />}
    </div>
  );
}

function Login({ onLogin, error }: { onLogin: (pw: string) => void; error: string }) {
  const [pw, setPw] = useState('');
  return (
    <main className="admin-main narrow">
      <form className="panel" onSubmit={(e: FormEvent) => { e.preventDefault(); onLogin(pw); }}>
        <h2>Admin sign in</h2>
        <p className="muted">Enter the admin password to manage assignees and the board.</p>
        <label className="field">Password
          <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <div className="inline-error" role="alert">{error}</div>}
        <button className="primary" type="submit" disabled={!pw}>Sign in</button>
      </form>
    </main>
  );
}

function Panel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const board = useBoard(); // live tasks + assignees (updates over SSE)
  const [msg, setMsg] = useState<Msg>(null);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ from: string; to: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const t of board.tasks) if (t.assignee) m[t.assignee] = (m[t.assignee] ?? 0) + 1;
    return m;
  }, [board.tasks]);
  const perColumn = useMemo(() => {
    const m: Record<string, number> = {};
    for (const t of board.tasks) m[t.status] = (m[t.status] ?? 0) + 1;
    return m;
  }, [board.tasks]);

  // Runs an admin call, shows the outcome, and logs out if the password stopped being valid.
  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ kind: 'ok', text: await fn() });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onUnauthorized();
      setMsg({ kind: 'err', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    act(async () => {
      const r = await api.addAssignee(n);
      board.setAssignees(r.assignees);
      setName('');
      return `Added ${n}.`;
    });
  };

  const rename = () => {
    if (!editing) return;
    const { from, to } = editing;
    if (!to.trim() || to.trim() === from) return setEditing(null);
    act(async () => {
      const r = await api.renameAssignee(from, to.trim());
      board.setAssignees(r.assignees);
      setEditing(null);
      return `Renamed ${from} to ${to.trim()} (${r.updated} task${r.updated === 1 ? '' : 's'} updated).`;
    });
  };

  const remove = (n: string) => {
    const c = counts[n] ?? 0;
    const warn = c ? ` Their ${c} task${c === 1 ? '' : 's'} will become unassigned.` : '';
    if (!window.confirm(`Remove ${n}?${warn}`)) return;
    act(async () => {
      const r = await api.removeAssignee(n);
      board.setAssignees(r.assignees);
      return `Removed ${n}${r.unassigned ? ` and unassigned ${r.unassigned} task${r.unassigned === 1 ? '' : 's'}` : ''}.`;
    });
  };

  const clearColumn = (id: string, title: string) => {
    const c = perColumn[id] ?? 0;
    if (!c) return;
    if (!window.confirm(`Delete all ${c} task${c === 1 ? '' : 's'} in "${title}"? This cannot be undone.`)) return;
    act(async () => `Deleted ${(await api.clearColumn(id)).deleted} tasks from ${title}.`);
  };

  const reset = () => {
    if (!window.confirm('Reset the whole board to the sample data? All tasks and assignees will be replaced.')) return;
    act(async () => { await api.resetBoard(); return 'Board reset to sample data.'; });
  };

  if (board.loading) return <div className="center">Loading…</div>;

  return (
    <main className="admin-main">
      {msg && <div className={msg.kind === 'ok' ? 'inline-ok' : 'inline-error'} role="status" onClick={() => setMsg(null)}>{msg.text}</div>}

      <section className="panel">
        <h2>Assignees <span className="count">{board.assignees.length}</span></h2>
        <p className="muted">Only people listed here can be assigned to tasks. Removing someone unassigns their tasks.</p>
        <form className="inline-form" onSubmit={add}>
          <input placeholder="New assignee name" aria-label="New assignee name" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} />
          <button className="primary" type="submit" disabled={busy || !name.trim()}>Add</button>
        </form>
        <ul className="asg-list">
          {board.assignees.length === 0 && <li className="muted">No assignees yet.</li>}
          {board.assignees.map((a) => (
            <li key={a} className="asg-row">
              <Avatar name={a} size={28} />
              {editing?.from === a ? (
                <form className="inline-form grow" onSubmit={(e) => { e.preventDefault(); rename(); }}>
                  <input autoFocus value={editing.to} maxLength={50} onChange={(e) => setEditing({ from: a, to: e.target.value })} />
                  <button className="primary" type="submit" disabled={busy}>Save</button>
                  <button type="button" onClick={() => setEditing(null)}>Cancel</button>
                </form>
              ) : (
                <>
                  <span className="asg-name">{a}</span>
                  <span className="muted asg-count">{counts[a] ?? 0} task{(counts[a] ?? 0) === 1 ? '' : 's'}</span>
                  <button disabled={busy} onClick={() => setEditing({ from: a, to: a })}>Rename</button>
                  <button className="danger" disabled={busy} onClick={() => remove(a)}>Remove</button>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2>Board tools</h2>
        <p className="muted">Bulk actions for admins. They apply to everyone's board immediately.</p>
        <ul className="asg-list">
          {board.columns.map((c) => (
            <li key={c.id} className="asg-row">
              <span className="asg-name">{c.title}</span>
              <span className="muted asg-count">{perColumn[c.id] ?? 0} tasks</span>
              <button className="danger" disabled={busy || !(perColumn[c.id] ?? 0)} onClick={() => clearColumn(c.id, c.title)}>Clear column</button>
            </li>
          ))}
        </ul>
        <div className="danger-zone">
          <div>
            <strong>Reset board</strong>
            <div className="muted">Replace everything with the sample tasks and assignees.</div>
          </div>
          <button className="danger" disabled={busy} onClick={reset}>Reset…</button>
        </div>
      </section>
    </main>
  );
}
