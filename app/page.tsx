import Link from "next/link";
import { getCosts } from "@/lib/costs";
import { analyse, type Status } from "@/lib/analytics";
import { DailyChart, StackedMonths, ChargeBar, Sparkline } from "./components/charts";

export const dynamic = "force-dynamic";

const usd = (n: number | null | undefined, digits = 2) =>
  n == null ? "-" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: digits, minimumFractionDigits: digits });
const pct = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "-" : `${n > 0 ? "+" : ""}${(n * 100).toFixed(1)}%`);
const changeClass = (n: number | null | undefined) => (n == null ? "muted" : n > 0.05 ? "over-text" : n < -0.05 ? "ok-text" : "muted");
const pillClass: Record<Status, string> = { "Over budget": "pill bad", "At risk": "pill warn", "On track": "pill good", "No budget": "pill" };

type Search = { account?: string; refresh?: string; demo?: string };

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const demo = params.demo === "1";
  const data = await getCosts({ force: params.refresh === "1", demo });
  const a = analyse(data);
  const q = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    if (demo) p.set("demo", "1");
    for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/?${s}` : "/";
  };

  const failed = data.sources.filter((s) => !s.ok);
  const notes = data.sources.filter((s) => s.ok && s.note);
  const sel = a.accounts.find((x) => x.id === params.account) ?? a.accounts[0];
  const spikes = new Set(a.anomalies.map((x) => x.day));
  const budgetUse = a.totals.budget ? a.totals.forecast / a.totals.budget : null;
  const hasData = a.accounts.length > 0;

  return (
    <>
      <header>
        <h1>FinOps Hub {demo && <span className="pill warn" style={{ marginLeft: 8 }}>Demo data</span>}</h1>
        <div className="actions">
          <span className="muted">Updated {new Date(data.fetchedAt).toUTCString().replace(" GMT", " UTC")}</span>
          <Link href={q({ refresh: "1", account: sel?.id })}><button className="primary">Refresh now</button></Link>
          <a href={`/api/export${demo ? "?demo=1" : ""}`}><button>Download CSV</button></a>
          <Link href={demo ? "/" : "/?demo=1"}><button>{demo ? "Show my data" : "View demo"}</button></Link>
        </div>
      </header>
      <main>
        {failed.map((s) => (
          <div className="card alert" key={s.accountId}>
            <b>Billing source {s.name} ({s.accountId}) could not be read.</b>
            <div className="error" style={{ marginTop: 6 }}>{s.error}</div>
            <p className="muted" style={{ marginBottom: 0 }}>
              Fix: give the Amplify environment the role <code>FinOpsHubComputeRole</code> (guide Step 4) and redeploy; check the
              CloudFormation stack exists in us-east-1. While you wait, <Link href="/?demo=1">view the dashboard with demo data</Link>.
            </p>
          </div>
        ))}
        {notes.map((s) => <div className="card note" key={"n" + s.accountId}>{s.name}: {s.note}</div>)}
        {!hasData && !failed.length && (
          <div className="card note">
            Connected. No cost data yet: AWS delivers the first bill export within 24 hours of creating the stack.{" "}
            <Link href="/?demo=1">View demo data</Link> meanwhile.
          </div>
        )}

        {/* ---------- KPI cards ---------- */}
        <div className="tiles">
          <div className="tile">
            <div className="label">Month to date</div>
            <div className="value">{usd(a.totals.mtd, 0)}</div>
            <div className="sub muted">Day {a.elapsed} of {a.daysInMonth}</div>
          </div>
          <div className="tile">
            <div className="label">Forecast month end</div>
            <div className="value">{usd(a.totals.forecast, 0)}</div>
            <div className={`sub ${changeClass(a.totals.mom)}`}>{pct(a.totals.mom)} vs last month</div>
          </div>
          <div className="tile">
            <div className="label">Last month</div>
            <div className="value">{usd(a.totals.last, 0)}</div>
            <div className="sub muted">{a.lastMonth}</div>
          </div>
          <div className="tile">
            <div className="label">Budget</div>
            <div className="value">{a.totals.budget ? usd(a.totals.budget, 0) : "-"}</div>
            <div className={`sub ${budgetUse && budgetUse > 1 ? "over-text" : "muted"}`}>
              {budgetUse ? `Forecast uses ${(budgetUse * 100).toFixed(0)}%` : "Set budgets in finops.config.json"}
            </div>
          </div>
          <div className="tile">
            <div className="label">Over budget</div>
            <div className={`value ${a.overCount ? "over-text" : "ok-text"}`}>{a.overCount} of {a.accounts.length}</div>
            <div className={`sub ${a.riskCount ? "warn-text" : "muted"}`}>{a.riskCount} more at risk</div>
          </div>
          <div className="tile">
            <div className="label">Credits &amp; discounts</div>
            <div className="value ok-text">{usd(Math.abs(a.totals.credits), 0)}</div>
            <div className="sub muted">This month</div>
          </div>
        </div>

        {/* ---------- Daily + spikes ---------- */}
        <div className="grid2">
          <div className="card">
            <h2>Daily spend, last 60 days</h2>
            <p className="muted chart-note">Bars: daily cost, all accounts. Line: 7-day average. Red: unusual spike.</p>
            <DailyChart days={a.dayTotals} spikes={spikes} />
          </div>
          <div className="card">
            <h2>Spikes detected</h2>
            {a.anomalies.length ? (
              <table>
                <thead><tr><th>Day</th><th className="num">Cost</th><th className="num">Usual</th><th>Biggest account</th></tr></thead>
                <tbody>
                  {a.anomalies.slice(-8).reverse().map((x) => (
                    <tr key={x.day}><td>{x.day}</td><td className="num over-text">{usd(x.cost, 0)}</td><td className="num muted">{usd(x.expected, 0)}</td><td>{x.account}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="muted">No unusual days. A day is flagged when it is far above the previous 14 days.</p>}
          </div>
        </div>

        {/* ---------- Monthly trend ---------- */}
        <div className="card">
          <h2>Monthly spend by service</h2>
          <StackedMonths stack={a.monthlyStack} keys={a.top5} />
        </div>

        {/* ---------- Services + charge types ---------- */}
        <div className="grid2">
          <div className="card">
            <h2>Top services this month</h2>
            <table>
              <thead><tr><th>Service</th><th className="num">Cost</th><th>Share</th><th className="num">vs last month</th></tr></thead>
              <tbody>
                {a.topServices.slice(0, 10).map((s) => {
                  const ch = s.last ? (s.cost / ((s.last * a.elapsed) / a.daysInMonth) - 1) : null;
                  return (
                    <tr key={s.service}>
                      <td>{s.service}</td>
                      <td className="num">{usd(s.cost, 0)}</td>
                      <td><div className="bar"><span style={{ width: `${Math.min(100, s.share * 100)}%` }} /></div></td>
                      <td className={`num ${changeClass(ch)}`}>{pct(ch)}</td>
                    </tr>
                  );
                })}
                {!a.topServices.length && <tr><td colSpan={4} className="muted">No services yet.</td></tr>}
              </tbody>
            </table>
            <p className="muted chart-note">“vs last month” compares to the same share of last month (pace), so it is fair mid-month.</p>
          </div>
          <div className="card">
            <h2>This month by charge type</h2>
            <ChargeBar groups={a.byGroup} />
            <p className="muted chart-note">Commitments are Savings Plans and Reserved Instance fees. Credits and discounts reduce your bill.</p>
          </div>
        </div>

        {/* ---------- Accounts ---------- */}
        <div className="card">
          <h2>Accounts</h2>
          <table>
            <thead>
              <tr>
                <th>Account</th><th>Owner</th><th className="num">Month to date</th><th className="num">Forecast</th>
                <th className="num">Last month</th><th className="num">Change</th><th className="num">Budget</th><th>Used</th><th>Status</th><th>6 months</th>
              </tr>
            </thead>
            <tbody>
              {a.accounts.map((r) => {
                const used = r.budget ? (r.mtd / r.budget) * 100 : null;
                return (
                  <tr key={r.id} className={r.id === sel?.id ? "selected" : ""}>
                    <td><Link href={q({ account: r.id })}><b>{r.name}</b></Link><div className="muted">{r.id}</div></td>
                    <td>{r.owner ?? "-"}</td>
                    <td className="num">{usd(r.mtd, 0)}</td>
                    <td className="num">{usd(r.forecast, 0)}</td>
                    <td className="num">{usd(r.last, 0)}</td>
                    <td className={`num ${changeClass(r.mom)}`}>{pct(r.mom)}</td>
                    <td className="num">{usd(r.budget, 0)}</td>
                    <td>{used == null ? <span className="muted">-</span> : (
                      <><div className={`bar ${used > 100 ? "over" : ""}`}><span style={{ width: `${Math.min(used, 100)}%` }} /></div><span className="muted">{used.toFixed(0)}%</span></>
                    )}</td>
                    <td><span className={pillClass[r.status]}>{r.status}</span></td>
                    <td><Sparkline values={r.trend.map((t) => t.cost)} /></td>
                  </tr>
                );
              })}
              {!a.accounts.length && <tr><td colSpan={10} className="muted">No accounts yet.</td></tr>}
            </tbody>
          </table>
          <p className="muted chart-note">Set names, owners and budgets in <code>finops.config.json</code> in your GitHub repo. Forecast = month to date + 7-day average × days left.</p>
        </div>

        {/* ---------- Account drill-down ---------- */}
        {sel && (
          <div className="card">
            <h2>{sel.name}: services this month</h2>
            <div className="tiles" style={{ marginBottom: 12 }}>
              <div className="tile"><div className="label">Month to date</div><div className="value">{usd(sel.mtd, 0)}</div></div>
              <div className="tile"><div className="label">Forecast</div><div className="value">{usd(sel.forecast, 0)}</div><div className={`sub ${changeClass(sel.mom)}`}>{pct(sel.mom)} vs last month</div></div>
              <div className="tile"><div className="label">Daily run rate</div><div className="value">{usd(sel.dailyAvg, 0)}</div><div className="sub muted">7-day average</div></div>
              <div className="tile"><div className="label">Status</div><div className="value" style={{ fontSize: 18, paddingTop: 6 }}><span className={pillClass[sel.status]}>{sel.status}</span></div></div>
            </div>
            <table>
              <thead><tr><th>Service</th><th className="num">This month</th><th className="num">Last month</th><th className="num">Pace vs last month</th></tr></thead>
              <tbody>
                {sel.services.slice(0, 15).map((s) => {
                  const ch = s.last ? s.cost / ((s.last * a.elapsed) / a.daysInMonth) - 1 : null;
                  return (
                    <tr key={s.service}><td>{s.service}</td><td className="num">{usd(s.cost)}</td><td className="num muted">{usd(s.last)}</td><td className={`num ${changeClass(ch)}`}>{pct(ch)}</td></tr>
                  );
                })}
                {!sel.services.length && <tr><td colSpan={4} className="muted">No costs this month yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted">Data: your CUR 2.0 bill export, read with Athena and cached for 60 minutes. AWS refreshes the export at least once a day.</p>
      </main>
    </>
  );
}
