import Link from "next/link";
import { getCosts, type AccountCosts } from "@/lib/costs";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

const usd = (n: number | null | undefined) =>
  n == null ? "-" : n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const ym = (offset = 0) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
};
const total = (a: AccountCosts | undefined, month: string) => a?.months.find((m) => m.month === month)?.total ?? null;

export default async function Page({ searchParams }: { searchParams: Promise<{ account?: string; refresh?: string }> }) {
  const params = await searchParams;
  const data = await getCosts(params.refresh === "1");
  const tm = ym(0), lm = ym(-1);

  const rows = data.accounts
    .filter((a) => !config.accounts[a.accountId]?.hidden)
    .map((a) => {
      const s = config.accounts[a.accountId] ?? {};
      return { ...a, name: s.name ?? a.billName, owner: s.owner, budget: s.monthlyBudget ?? null, mtd: total(a, tm), last: total(a, lm) };
    })
    .sort((x, y) => (y.mtd ?? 0) - (x.mtd ?? 0));

  const sum = (f: (r: (typeof rows)[number]) => number | null) => rows.reduce((t, r) => t + (f(r) ?? 0), 0);
  const over = rows.filter((r) => r.budget && (r.mtd ?? 0) > r.budget).length;
  const sel = rows.find((r) => r.accountId === params.account) ?? rows[0];
  const selNow = sel?.months.find((m) => m.month === tm);
  const maxMonth = Math.max(1, ...(sel?.months.map((m) => m.total) ?? [1]));
  const failed = data.sources.filter((s) => !s.ok);

  return (
    <>
      <header>
        <h1>FinOps Hub</h1>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span className="muted">Updated {new Date(data.fetchedAt).toUTCString()}</span>
          <Link href={`/?refresh=1${sel ? `&account=${sel.accountId}` : ""}`}><button className="primary">Refresh now</button></Link>
        </div>
      </header>
      <main>
        {failed.map((s) => (
          <div className="card" key={s.accountId} style={{ borderColor: "var(--bad)" }}>
            <b>Billing source {s.name} ({s.accountId}) could not be read.</b>
            <div className="error" style={{ marginTop: 6 }}>{s.error}</div>
            <p className="muted" style={{ marginBottom: 0 }}>
              Most common causes: the CloudFormation stack is not deployed in that account, the Amplify environment role is
              not set yet, or the first bill export has not arrived (allow up to 24 hours).
            </p>
          </div>
        ))}

        <div className="tiles">
          <div className="tile"><div className="label">Month to date, all accounts</div><div className="value">{usd(sum((r) => r.mtd))}</div></div>
          <div className="tile"><div className="label">Last month, all accounts</div><div className="value">{usd(sum((r) => r.last))}</div></div>
          <div className="tile"><div className="label">Total monthly budget</div><div className="value">{sum((r) => r.budget) ? usd(sum((r) => r.budget)) : "-"}</div></div>
          <div className="tile"><div className="label">Accounts over budget</div><div className={`value ${over ? "over-text" : "ok-text"}`}>{over} / {rows.length}</div></div>
        </div>

        <div className="card">
          <h2>Accounts</h2>
          <table>
            <thead>
              <tr><th>Account</th><th>Owner</th><th className="num">Month to date</th><th className="num">Last month</th><th className="num">Budget</th><th>Used</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const pct = r.budget && r.mtd != null ? (r.mtd / r.budget) * 100 : null;
                return (
                  <tr key={r.accountId} className={r.accountId === sel?.accountId ? "selected" : ""}>
                    <td><Link href={`/?account=${r.accountId}`}><b>{r.name}</b></Link><div className="muted">{r.accountId}</div></td>
                    <td>{r.owner ?? "-"}</td>
                    <td className="num">{usd(r.mtd)}</td>
                    <td className="num">{usd(r.last)}</td>
                    <td className="num">{usd(r.budget)}</td>
                    <td>
                      {pct == null ? <span className="muted">-</span> : (
                        <>
                          <div className={`bar ${pct > 100 ? "over" : ""}`}><span style={{ width: `${Math.min(pct, 100)}%` }} /></div>
                          <span className={pct > 100 ? "over-text" : "muted"}>{pct.toFixed(0)}%</span>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!rows.length && !failed.length && (
                <tr><td colSpan={6} className="muted">No cost data yet. The first bill export can take up to 24 hours after you deploy the CloudFormation stack.</td></tr>
              )}
            </tbody>
          </table>
          <p className="muted" style={{ marginBottom: 0 }}>Set names, owners and budgets in <code>finops.config.json</code> in your GitHub repo.</p>
        </div>

        {sel && (
          <div className="card">
            <h2>{sel.name}: last {config.monthsToShow} months</h2>
            <div className="trend">
              {sel.months.map((m) => (
                <div className="col" key={m.month}>
                  <b>{usd(m.total)}</b>
                  <span className="b" style={{ height: `${Math.max(0, (m.total / maxMonth) * 100)}%`, opacity: m.month === tm ? 1 : 0.55 }} />
                  <small>{m.month}</small>
                </div>
              ))}
            </div>
            <h2 style={{ marginTop: 24 }}>{sel.name}: this month by service</h2>
            <table>
              <thead><tr><th>Service</th><th className="num">Cost</th><th className="num">Share</th></tr></thead>
              <tbody>
                {(selNow?.services ?? []).slice(0, 20).map((s) => (
                  <tr key={s.service}>
                    <td>{s.service}</td>
                    <td className="num">{usd(s.amount)}</td>
                    <td className="num">{selNow?.total ? ((s.amount / selNow.total) * 100).toFixed(1) + "%" : "-"}</td>
                  </tr>
                ))}
                {!selNow?.services.length && <tr><td colSpan={3} className="muted">No costs recorded this month yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted">Data: your CUR 2.0 bill export, read with Athena and cached for {config.cacheMinutes} minutes. AWS refreshes the export at least once a day.</p>
      </main>
    </>
  );
}
