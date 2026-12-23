"use client";
import { useState } from "react";

export function LoginForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
      const j = await r.json();
      if (!j.ok) { setMsg(j.message); return; }
      window.location.href = j.mustChange ? "/account?first=1" : next;
    } catch (err) { setMsg(String(err)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit}>
      <label>Email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
      <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <button type="submit" className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      {msg && <div className="small bad-text">{msg}</div>}
    </form>
  );
}

export function PasswordForm({ first }: { first?: boolean }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== again) { setMsg({ ok: false, text: "The new passwords do not match." }); return; }
    const r = await fetch("/api/auth/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ current, next }) });
    const j = await r.json();
    setMsg({ ok: j.ok, text: j.message });
    if (j.ok) { setCurrent(""); setNext(""); setAgain(""); if (first) setTimeout(() => (window.location.href = "/"), 900); }
  }
  return (
    <form onSubmit={submit} className="userform" style={{ maxWidth: 720 }}>
      <label>{first ? "Temporary password" : "Current password"}<input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <label>New password (10+ characters)<input type="password" autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} /></label>
      <label>New password again<input type="password" autoComplete="new-password" minLength={10} required value={again} onChange={(e) => setAgain(e.target.value)} /></label>
      <button type="submit" className="primary">Change password</button>
      {msg && <div className={`small ${msg.ok ? "good-text" : "bad-text"}`} style={{ gridColumn: "1 / -1" }}>{msg.text}</div>}
    </form>
  );
}
