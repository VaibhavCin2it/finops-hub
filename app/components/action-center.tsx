"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";

type Field = { name: string; label: string; placeholder?: string; value?: string; type?: "text" | "number" | "email" };
type Opp = {
  id: string; category: string; title: string; detail: string; account: string; accountName: string; region: string;
  resourceId: string; savings: number; effort: string; risk: string; link?: string; source: string;
  action?: { kind: string; label: string; confirm: string; fields?: Field[]; paramName?: string };
};
type Status = "open" | "in_progress" | "done" | "dismissed";
type ItemState = { status: Status; owner?: string; note?: string; savings?: number; title?: string; updatedAt?: string; by?: string };
type Activity = { at: string; type: string; message: string; ok?: boolean; kind?: string; resourceId?: string };
type Store = { shared: boolean; writable: boolean; reason: string };

const LOCAL = "finops-action-center-v1";
const STATUS_LABEL: Record<Status, string> = { open: "Open", in_progress: "In progress", done: "Done", dismissed: "Dismissed" };
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n && n < 100 ? 2 : 0 });
const load = (): Record<string, ItemState> => { try { return JSON.parse(localStorage.getItem(LOCAL) ?? "{}"); } catch { return {}; } };
const keep = (s: Record<string, ItemState>) => { try { localStorage.setItem(LOCAL, JSON.stringify(s)); } catch { /* storage unavailable */ } };

export function ActionCenter({ items, actions, demo }: { items: Opp[]; actions: { enabled: boolean; reason: string; login?: boolean }; demo: boolean }) {
  const [state, setState] = useState<Record<string, ItemState>>({});
  const [activity, setActivity] = useState<Activity[]>([]);
  const [store, setStore] = useState<Store>({ shared: false, writable: false, reason: "Loading…" });
  const [password, setPassword] = useState("");
  const [who, setWho] = useState("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [acct, setAcct] = useState("All");
  const [show, setShow] = useState<"active" | "all" | Status>("active");
  const [runnable, setRunnable] = useState(false);
  const [sort, setSort] = useState<"savings" | "account" | "category">("savings");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [limit, setLimit] = useState(50);

  useEffect(() => {
    try { setPassword(sessionStorage.getItem("finops-pw") ?? ""); setWho(localStorage.getItem("finops-who") ?? ""); } catch { /* ignore */ }
    fetch(`/api/action-center${demo ? "?demo=1" : ""}`).then((r) => r.json()).then((j) => {
      setStore(j.store);
      if (j.store?.shared) { setState(j.state.items ?? {}); setActivity((j.state.activity ?? []).slice().reverse()); } else setState(load());
    }).catch(() => { setStore({ shared: false, writable: false, reason: "Changes stay in this browser." }); setState(load()); });
  }, [demo]);

  const statusOf = (id: string): Status => state[id]?.status ?? "open";
  const cats = useMemo(() => ["All", ...[...new Set(items.map((i) => i.category))]], [items]);
  const accts = useMemo(() => ["All", ...[...new Set(items.map((i) => i.accountName).filter(Boolean))].sort()], [items]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = items
    .filter((i) => cat === "All" || i.category === cat)
    .filter((i) => acct === "All" || i.accountName === acct)
    .filter((i) => (show === "all" ? true : show === "active" ? ["open", "in_progress"].includes(statusOf(i.id)) : statusOf(i.id) === show))
    .filter((i) => !runnable || !!i.action)
    .filter((i) => words.every((w) => `${i.title} ${i.detail} ${i.accountName} ${i.region} ${i.resourceId} ${i.category}`.toLowerCase().includes(w)))
    .sort((x, y) => (sort === "savings" ? y.savings - x.savings : sort === "account" ? x.accountName.localeCompare(y.accountName) : x.category.localeCompare(y.category)));

  const sum = (st: Status[]) => items.filter((i) => st.includes(statusOf(i.id))).reduce((t, i) => t + i.savings, 0);
  const count = (st: Status[]) => items.filter((i) => st.includes(statusOf(i.id))).length;
  const realized = Object.entries(state).filter(([, v]) => v.status === "done").reduce((t, [id, v]) => t + (items.find((i) => i.id === id)?.savings ?? v.savings ?? 0), 0);
  const selSavings = items.filter((i) => sel.has(i.id)).reduce((t, i) => t + i.savings, 0);

  async function setStatuses(ids: string[], status: Status, extra: Partial<ItemState> = {}) {
    const changes = ids.map((id) => {
      const it = items.find((i) => i.id === id);
      return { id, status, owner: extra.owner ?? state[id]?.owner, note: extra.note ?? state[id]?.note, savings: it?.savings, title: it?.title };
    });
    const next = { ...state };
    for (const c of changes) next[c.id] = { ...next[c.id], ...c, updatedAt: new Date().toISOString(), by: who || undefined };
    if (store.shared && store.writable) {
      if (!actions.login && !password) { setMsg({ ok: false, text: "Enter the actions password (top right) to save changes for everyone." }); return; }
      const r = await fetch("/api/action-center", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ changes, password, by: who }) });
      const j = await r.json();
      setMsg({ ok: j.ok, text: j.message });
      if (!j.ok) return;
      setState(j.state.items); setActivity(j.state.activity.slice().reverse());
    } else {
      setState(next); keep(next);
      setActivity((a) => [{ at: new Date().toISOString(), type: "status", message: `${changes.length === 1 ? changes[0].title : `${changes.length} items`} → ${STATUS_LABEL[status]} (this browser)` }, ...a]);
    }
    setSel(new Set());
  }

  const exportCsv = () => {
    const rows = [["id", "category", "title", "account", "region", "resource", "monthly_savings", "effort", "status", "owner", "note"],
      ...shown.map((i) => [i.id, i.category, i.title, i.accountName, i.region, i.resourceId, i.savings.toFixed(2), i.effort, statusOf(i.id), state[i.id]?.owner ?? "", state[i.id]?.note ?? ""])];
    const esc = (v: string) => (/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""');
    const blob = new Blob([rows.map((r) => r.map((v) => `"${esc(String(v))}"`).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "finops-action-center.csv"; a.click();
  };

  return (
    <div>
      <div className="tiles">
        <div className="tile hero"><div className="label">Open opportunities</div><div className="value">{usd(sum(["open"]))}<span className="per">/mo</span></div><div className="sub">{count(["open"])} items · {usd(sum(["open"]) * 12)} a year</div></div>
        <div className="tile"><div className="label">In progress</div><div className="value">{usd(sum(["in_progress"]))}<span className="per">/mo</span></div><div className="sub">{count(["in_progress"])} items</div></div>
        <div className="tile"><div className="label">Realized savings</div><div className="value good-text">{usd(realized)}<span className="per">/mo</span></div><div className="sub">{count(["done"])} done · {usd(realized * 12)} a year</div></div>
        <div className="tile"><div className="label">Dismissed</div><div className="value">{count(["dismissed"])}</div><div className="sub">{usd(sum(["dismissed"]))}/mo not pursued</div></div>
      </div>

      <div className="card">
        <div className="ac-bar">
          <input className="ac-search" placeholder="Search title, account, resource…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={acct} onChange={(e) => setAcct(e.target.value)} aria-label="Account">{accts.map((a) => <option key={a}>{a}</option>)}</select>
          <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Status">
            <option value="active">Open + in progress</option><option value="all">All statuses</option>
            {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort">
            <option value="savings">Biggest saving first</option><option value="account">By account</option><option value="category">By category</option>
          </select>
          <label className="ac-check"><input type="checkbox" checked={runnable} onChange={(e) => setRunnable(e.target.checked)} /> Can run from here</label>
          <button type="button" className="btn" onClick={exportCsv}>⇩ CSV</button>
        </div>
        <div className="seg" style={{ marginTop: 10 }}>
          {cats.map((c) => {
            const n = c === "All" ? items.length : items.filter((i) => i.category === c).length;
            return <button key={c} type="button" className={`btn${cat === c ? " primary" : ""}`} onClick={() => setCat(c)}>{c} <span className="muted small">{n}</span></button>;
          })}
        </div>
        <div className="ac-store small">
          <span className={store.shared && store.writable ? "good-text" : "muted"}>{store.shared && store.writable ? "✓ Shared with your team." : "ⓘ"} {store.reason}</span>
          <span className="ac-who">
            {!actions.login && <input placeholder="Your name" value={who} onChange={(e) => { setWho(e.target.value); try { localStorage.setItem("finops-who", e.target.value); } catch { /* ignore */ } }} />}
            {!actions.login && (store.writable || actions.enabled) && <input type="password" placeholder="Actions password" value={password} autoComplete="off" onChange={(e) => { setPassword(e.target.value); try { sessionStorage.setItem("finops-pw", e.target.value); } catch { /* ignore */ } }} />}
          </span>
        </div>
        {msg && <div className={`small ${msg.ok ? "good-text" : "bad-text"}`} style={{ marginTop: 6 }}>{msg.text}</div>}

        {sel.size > 0 && (
          <div className="ac-bulk">
            <b>{sel.size} selected</b> · {usd(selSavings)}/mo
            <button type="button" className="btn" onClick={() => setStatuses([...sel], "in_progress", { owner: who || undefined })}>Start (assign to me)</button>
            <button type="button" className="btn" onClick={() => setStatuses([...sel], "done")}>Mark done</button>
            <button type="button" className="btn" onClick={() => setStatuses([...sel], "dismissed")}>Dismiss</button>
            <button type="button" className="btn" onClick={() => setStatuses([...sel], "open")}>Reopen</button>
            <button type="button" className="btn" onClick={() => setSel(new Set())}>Clear</button>
          </div>
        )}

        <div className="tablewrap"><table className="ac-table">
          <thead><tr>
            <th style={{ width: 28 }}><input type="checkbox" aria-label="Select all shown" checked={shown.length > 0 && shown.every((i) => sel.has(i.id))} onChange={(e) => setSel(e.target.checked ? new Set(shown.map((i) => i.id)) : new Set())} /></th>
            <th>Opportunity</th><th>Account</th><th className="num">Saving / mo</th><th>Effort</th><th>Status</th><th>Action</th>
          </tr></thead>
          <tbody>
            {shown.slice(0, limit).map((i) => {
              const st = state[i.id];
              return (
                <tr key={i.id} className={sel.has(i.id) ? "selected" : ""}>
                  <td><input type="checkbox" aria-label={`Select ${i.title}`} checked={sel.has(i.id)} onChange={(e) => { const s = new Set(sel); if (e.target.checked) s.add(i.id); else s.delete(i.id); setSel(s); }} /></td>
                  <td>
                    <span className={`pill cat-${i.category.toLowerCase()}`}>{i.category}</span> <b>{i.title}</b>
                    <div className="muted small">{i.detail}</div>
                    <div className="muted small">Risk: {i.risk} · {i.source}{i.link && <> · <a href={i.link.startsWith("http") ? i.link : `${i.link}${demo ? (i.link.includes("?") ? "&" : "?") + "demo=1" : ""}`} target={i.link.startsWith("http") ? "_blank" : undefined} rel="noreferrer">details</a></>}</div>
                    {st?.owner || st?.note ? <div className="small">{st.owner && <span className="pill">👤 {st.owner}</span>} {st.note && <span className="muted">“{st.note}”</span>}</div> : null}
                  </td>
                  <td className="small">{i.account ? <Link href={`/accounts?id=${i.account}${demo ? "&demo=1" : ""}`}>{i.accountName}</Link> : i.accountName}<div className="muted">{i.region}</div></td>
                  <td className="num">{i.savings ? <b>{usd(i.savings)}</b> : <span className="muted">-</span>}</td>
                  <td><span className={`pill ${i.effort === "Low" ? "good" : i.effort === "Medium" ? "warn" : "serious"}`}>{i.effort}</span></td>
                  <td>
                    <select value={statusOf(i.id)} onChange={(e) => setStatuses([i.id], e.target.value as Status)} aria-label="Status">
                      {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                    </select>
                    <button type="button" className="linkbtn small" onClick={() => { const note = prompt("Note (who, ticket, decision):", st?.note ?? ""); if (note !== null) setStatuses([i.id], statusOf(i.id), { note, owner: st?.owner ?? (who || undefined) }); }}>note</button>
                  </td>
                  <td>
                    {i.action ? (
                      <button type="button" className="btn" onClick={() => setOpen(open === i.id ? null : i.id)} disabled={!actions.enabled} title={actions.enabled ? "" : actions.reason}>{i.action.label}{!actions.enabled && " (off)"}</button>
                    ) : <span className="muted small">{i.link?.startsWith("http") ? "In AWS console" : "Review"}</span>}
                    {open === i.id && i.action && <RunPanel item={i} login={!!actions.login} password={password} onDone={(ok, text, dry) => { setMsg({ ok, text }); setActivity((a) => [{ at: new Date().toISOString(), type: "action", ok, message: text }, ...a]); if (ok && !dry) setStatuses([i.id], "done"); }} />}
                  </td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={7} className="muted">Nothing matches these filters. 🎉</td></tr>}
          </tbody>
        </table></div>
        {shown.length > limit && <p className="small"><button type="button" className="btn" onClick={() => setLimit(limit + 100)}>Show more ({shown.length - limit} left)</button></p>}
        {!actions.enabled && <p className="small muted">Running actions: {actions.reason}</p>}
      </div>

      <div className="card">
        <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>Activity</h2>
        <p className="small muted" style={{ marginTop: 0 }}>Status changes and actions run from the hub{store.shared ? ", shared with everyone" : ", in this browser"}.</p>
        {activity.length ? (
          <table><tbody>{activity.slice(0, 40).map((x, k) => (
            <tr key={k}><td className="small muted mono" style={{ width: 150 }}>{new Date(x.at).toLocaleString()}</td><td>{x.type === "action" ? (x.ok ? "✓ " : "✗ ") : "• "}{x.message}</td></tr>
          ))}</tbody></table>
        ) : <p className="muted small">No activity yet.</p>}
      </div>
    </div>
  );
}

function RunPanel({ item, password, login, onDone }: { item: Opp; password: string; login: boolean; onDone: (ok: boolean, text: string, dry: boolean) => void }) {
  const a = item.action!;
  const [vals, setVals] = useState<Record<string, string>>(Object.fromEntries((a.fields ?? []).map((f) => [f.name, f.value ?? ""])));
  const [pw, setPw] = useState(password);
  const [confirm, setConfirm] = useState("");
  const [dryOk, setDryOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null);
  const params = a.kind === "tagResource" ? { tags: JSON.stringify(Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim()))) } : a.fields ? vals : undefined;

  async function send(dryRunOnly: boolean) {
    setBusy(true); setRes(null);
    try {
      const r = await fetch("/api/actions", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: a.kind, account: item.account, region: item.region, resourceId: item.resourceId, password: pw, confirm, dryRunOnly, params }) });
      const j = await r.json();
      setRes({ ok: !!j.ok, message: j.message ?? "No response" });
      if (dryRunOnly) setDryOk(!!j.ok); else onDone(!!j.ok, j.message ?? "", false);
    } catch (e) { setRes({ ok: false, message: String(e) }); } finally { setBusy(false); }
  }
  return (
    <div className="actbox">
      {(a.fields ?? []).map((f) => (
        <label key={f.name} className="small">{f.label}<input type={f.type ?? "text"} value={vals[f.name] ?? ""} placeholder={f.placeholder} onChange={(e) => { setVals({ ...vals, [f.name]: e.target.value }); setDryOk(false); }} /></label>
      ))}
      {!login && <input type="password" placeholder="Actions password" value={pw} onChange={(e) => { setPw(e.target.value); setDryOk(false); }} autoComplete="off" />}
      <button type="button" onClick={() => send(true)} disabled={busy || (!login && !pw)}>1. Dry run</button>
      {dryOk && <>
        <input placeholder={`Type ${a.confirm} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <button type="button" className="danger" onClick={() => send(false)} disabled={busy || confirm.trim() !== a.confirm}>2. {a.label}</button>
      </>}
      {busy && <span className="muted small">Working…</span>}
      {res && <div className={`result ${res.ok ? "good-text" : "bad-text"}`}>{res.message}</div>}
    </div>
  );
}
