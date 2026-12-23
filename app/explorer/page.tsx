import { explorer, DIMENSIONS } from "@/lib/detail";
import { dimensions } from "@/lib/dimensions";
import { parseExplorer } from "@/lib/explorer-query";
import { getCosts, accountName } from "@/lib/costs";
import { toSeries, lastDays } from "@/lib/within";
import { monthsBack } from "@/lib/periods";
import { StackedBars, Sparkline } from "../components/charts";
import { Header, Card, Notice, usd, pct, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";


export default async function Explorer({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const q = parseExplorer(sp);
  const [res, costs] = await Promise.all([explorer(q, { demo }), getCosts({ demo })]);
  const periods = q.gran === "day" ? lastDays(q.range) : monthsBack(q.range);
  const label = (k: string) => (q.dim === "account" ? accountName(costs, k) : k);
  const rows = res.rows.map((r) => ({ ...r, key: label(r.key) }));
  const { series, totals } = toSeries(rows, periods, 8);
  const grand = [...totals.values()].reduce((t, v) => t + v, 0);
  const keys = [...totals].sort((a, b) => b[1] - a[1]);
  const byKeyPeriod = new Map<string, number>();
  for (const r of rows) byKeyPeriod.set(r.key + "|" + r.period, (byKeyPeriod.get(r.key + "|" + r.period) ?? 0) + r.cost);
  const showCols = q.gran === "month" && periods.length <= 6;
  const services = [...new Set(costs.monthly.map((r) => r.service))].sort();
  const accounts = [...new Set(costs.monthly.map((r) => r.account))];
  const csv = href("/api/explorer", demo, { dim: q.dim, tag: q.tag, gran: q.gran, range: q.range, metric: q.metric, service: q.filterService, account: q.filterAccount });

  return (
    <>
      <Header title="Cost Explorer" sub="Slice cost by any dimension, tag or cost centre" path="/explorer" demo={demo}>
        <a className="btn" href={csv}>⇩ CSV</a>
      </Header>
      <main>
        <Card>
          <form className="filters" method="get">
            {demo && <input type="hidden" name="demo" value="1" />}
            <label>Group by
              <select name="dim" defaultValue={q.dim}>
                {Object.entries(DIMENSIONS).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}
                {dimensions(demo).map((d) => <option key={d.name} value={`rule:${d.name}`}>{d.name} (rule)</option>)}
                <option value="tag">Tag…</option>
              </select>
            </label>
            <label>Tag key (for Tag…)<input name="tag" defaultValue={q.tag ?? ""} placeholder="e.g. Application" style={{ width: 150 }} /></label>
            <label>Granularity
              <select name="gran" defaultValue={q.gran}><option value="month">Monthly</option><option value="day">Daily</option></select>
            </label>
            <label>Range
              <select name="range" defaultValue={String(q.range)}>
                {q.gran === "day" ? [14, 30, 60, 90].map((n) => <option key={n} value={n}>Last {n} days</option>)
                  : [1, 3, 6, 12].map((n) => <option key={n} value={n}>Last {n} month{n > 1 ? "s" : ""}</option>)}
              </select>
            </label>
            <label>Cost
              <select name="metric" defaultValue={q.metric}><option value="unblended">Unblended (invoice)</option><option value="effective">Amortized (effective)</option></select>
            </label>
            <label>Service
              <select name="service" defaultValue={q.filterService ?? ""}><option value="">All services</option>{services.map((s) => <option key={s}>{s}</option>)}</select>
            </label>
            <label>Account
              <select name="account" defaultValue={q.filterAccount ?? ""}><option value="">All accounts</option>{accounts.map((a) => <option key={a} value={a}>{accountName(costs, a)}</option>)}</select>
            </label>
            <button className="primary" type="submit">Apply</button>
          </form>
          {res.usedSummary && <Notice tone="info" title="Showing the summary export">{res.status.error} Region, usage type, instance type, tags and amortized cost need the detailed export.</Notice>}
          {!res.status.available && !res.usedSummary && <Notice tone="warn" title="This view needs the detailed bill export">{res.status.error}</Notice>}
        </Card>

        <Card title={`${grand ? usd(grand) : "-"} · ${DIMENSIONS[q.dim]?.label ?? (q.dim.startsWith("rule:") ? q.dim.slice(5) : `Tag ${q.tag ?? ""}`)} · ${q.gran === "day" ? `last ${q.range} days` : `last ${q.range} months`}`}
          hint={q.metric === "effective" ? "Amortized: Savings Plan and RI discounts spread onto the usage they cover." : "Unblended: as invoiced."}>
          <StackedBars labels={periods} series={series} height={280} showTotals={q.gran === "month"} />
        </Card>

        <Card title="Breakdown">
          <div className="tablewrap"><table>
            <thead><tr>
              <th>{DIMENSIONS[q.dim]?.label ?? (q.dim.startsWith("rule:") ? q.dim.slice(5) : q.tag)}</th>
              {showCols && periods.map((p) => <th key={p} className="num">{p}</th>)}
              <th className="num">Total</th><th className="num">Share</th>{!showCols && <th>Trend</th>}
            </tr></thead>
            <tbody>
              {keys.slice(0, 60).map(([k, v]) => (
                <tr key={k}>
                  <td>{k}</td>
                  {showCols && periods.map((p) => <td key={p} className="num">{usd(byKeyPeriod.get(k + "|" + p) ?? 0)}</td>)}
                  <td className="num"><b>{usd(v)}</b></td>
                  <td className="num muted">{pct(grand ? v / grand : null, 1)}</td>
                  {!showCols && <td><Sparkline values={periods.map((p) => byKeyPeriod.get(k + "|" + p) ?? 0)} /></td>}
                </tr>
              ))}
              {!keys.length && <tr><td colSpan={9} className="muted">No cost in this range.</td></tr>}
            </tbody>
            {keys.length > 1 && (
              <tfoot><tr><td>Total</td>{showCols && periods.map((p) => <td key={p} className="num">{usd(keys.reduce((t, [k]) => t + (byKeyPeriod.get(k + "|" + p) ?? 0), 0))}</td>)}<td className="num">{usd(grand)}</td><td className="num">100%</td>{!showCols && <td />}</tr></tfoot>
            )}
          </table></div>
          {keys.length > 60 && <p className="muted small">Showing the top 60 of {keys.length}. Download the CSV for all.</p>}
        </Card>
      </main>
    </>
  );
}
