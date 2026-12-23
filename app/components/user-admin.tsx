"use client";
import { useState } from "react";

type U = { email: string; name: string; role: string; disabled?: boolean; mustChange?: boolean; createdAt: string; createdBy?: string; lastLogin?: string; builtIn?: boolean };
const ROLES = [["admin", "Admin"], ["operator", "Operator"], ["viewer", "Viewer"]] as const;
const when = (s?: string) => (s ? new Date(s).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" }) : "-");

export function UserAdmin({ initial, me }: { initial: U[]; me: string }) {
  const [users, setUsers] = useState<U[]>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState({ email: "", name: "", role: "viewer", password: "" });
  const [reset, setReset] = useState<{ email: string; password: string } | null>(null);

  async function call(method: string, body: object) {
    const r = await fetch("/api/admin/users", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    setMsg({ ok: j.ok, text: j.message });
    if (j.ok) {
      const l = await (await fetch("/api/admin/users", { cache: "no-store" })).json();
      if (l.ok) setUsers(l.users);
    }
    return j.ok as boolean;
  }

  return (
    <>
      <section className="card">
        <div className="card-head"><div><h2>Add a user</h2><p className="hint">They sign in with this email and the temporary password, then must choose their own. Send the temporary password to them yourself, separately from the link.</p></div></div>
        <form className="userform" onSubmit={async (e) => { e.preventDefault(); if (await call("POST", form)) setForm({ email: "", name: "", role: "viewer", password: "" }); }}>
          <label>Email<input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@company.com" /></label>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Full name" /></label>
          <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Temporary password<input type="password" autoComplete="new-password" required minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="10+ characters" /></label>
          <button type="submit" className="primary">Add user</button>
        </form>
        {msg && <div className={`small ${msg.ok ? "good-text" : "bad-text"}`} style={{ marginTop: 8 }}>{msg.text}</div>}
      </section>

      <section className="card">
        <div className="card-head"><div><h2>Users ({users.length})</h2><p className="hint">Role changes and disabling take effect within 30 seconds, also for people who are signed in.</p></div></div>
        <div className="tablewrap"><table>
          <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Last sign-in</th><th>Created</th><th></th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.email}>
                <td><b>{u.name}</b><div className="muted small">{u.email}</div></td>
                <td>{u.builtIn || u.email === me
                  ? <span className="pill">{ROLES.find(([v]) => v === u.role)?.[1]}</span>
                  : <select value={u.role} onChange={(e) => call("PATCH", { email: u.email, role: e.target.value })}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</td>
                <td>{u.builtIn ? <span className="pill info">Built-in admin</span> : u.disabled ? <span className="pill bad">Disabled</span> : u.mustChange ? <span className="pill warn">Must set password</span> : <span className="pill good">Active</span>}</td>
                <td className="small">{when(u.lastLogin)}</td>
                <td className="small">{when(u.createdAt)}{u.createdBy && <div className="muted">by {u.createdBy}</div>}</td>
                <td>
                  {!u.builtIn && u.email !== me && (
                    <div className="actions">
                      <button type="button" onClick={() => call("PATCH", { email: u.email, disabled: !u.disabled })}>{u.disabled ? "Enable" : "Disable"}</button>
                      <button type="button" onClick={() => setReset({ email: u.email, password: "" })}>Reset password</button>
                      <button type="button" className="danger" onClick={() => { if (confirm(`Delete ${u.email}? They will no longer be able to sign in.`)) call("DELETE", { email: u.email }); }}>Delete</button>
                    </div>
                  )}
                  {reset?.email === u.email && (
                    <form className="actions" style={{ marginTop: 6 }} onSubmit={async (e) => { e.preventDefault(); if (await call("PATCH", { email: u.email, password: reset.password })) setReset(null); }}>
                      <input type="password" autoComplete="new-password" minLength={10} required placeholder="New temporary password" value={reset.password} onChange={(e) => setReset({ ...reset, password: e.target.value })} />
                      <button type="submit" className="primary">Save</button>
                      <button type="button" onClick={() => setReset(null)}>Cancel</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
