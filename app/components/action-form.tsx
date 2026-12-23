"use client";
import { useState } from "react";

type Props = { kind: string; account: string; region: string; resourceId: string; confirmWord: string; label: string; enabled: boolean; demo: boolean; login?: boolean };

/** Opt-in action: password → EC2 dry run → typed confirmation → run. */
export function ActionForm({ kind, account, region, resourceId, confirmWord, label, enabled, demo, login }: Props) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [dryOk, setDryOk] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  if (!enabled || demo) {
    return <span className="muted small" title={demo ? "Actions are not available on demo data" : "Actions are off (see the note above)"}>{label} (off)</span>;
  }

  async function send(dryRunOnly: boolean) {
    setBusy(true);
    setResult(null);
    try {
      const r = await fetch("/api/actions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, account, region, resourceId, password, confirm, dryRunOnly }),
      });
      const j = await r.json();
      setResult({ ok: !!j.ok, message: j.message ?? "No response" });
      if (dryRunOnly) setDryOk(!!j.ok);
    } catch (e) {
      setResult({ ok: false, message: String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="act">
      <summary><span className="btn">{label}</span></summary>
      <div className="actbox">
        {!login && <input type="password" placeholder="Actions password" value={password} onChange={(e) => { setPassword(e.target.value); setDryOk(false); }} autoComplete="off" />}
        <button type="button" onClick={() => send(true)} disabled={busy || (!login && !password)}>1. Dry run</button>
        {dryOk && (
          <>
            <input placeholder={`Type ${confirmWord} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            <button type="button" className="danger" onClick={() => send(false)} disabled={busy || confirm.trim() !== confirmWord}>2. {label}</button>
          </>
        )}
        {busy && <span className="muted small">Working…</span>}
        {result && <div className={`result ${result.ok ? "good-text" : "bad-text"}`}>{result.message}</div>}
      </div>
    </details>
  );
}
