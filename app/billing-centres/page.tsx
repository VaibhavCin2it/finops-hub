import Link from "next/link";
import { getCosts } from "@/lib/costs";
import { analyse } from "@/lib/analytics";
import { billingCentres, centreTrend } from "@/lib/billing";
import { dimensions, findDimension } from "@/lib/dimensions";
import { config } from "@/lib/config";
import { toSeries } from "@/lib/within";
import { monthsBack } from "@/lib/periods";
import { StackedBars } from "../components/charts";
import { Header, Tile, Card, Notice, usd, signedPct, changeClass, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function BillingCentres({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const data = await getCosts({ demo, force: sp.refresh === "1" });
  const a = analyse(data);
  const dims = dimensions(demo);
  const dim = findDimension(sp.dim ?? (demo ? "Customer" : config.billing.dimension), demo);
  const months = monthsBack(6);
  const month = months.includes(sp.month ?? "") ? sp.month! : a.thisMonth;

  if (!dim) {
    return (
      <>
        <Header title="Billing centres" sub="Customers and business units, with markup for rebilling" path="/billing-centres" demo={demo} />
        <main><Notice tone="info" title="No rule-based dimensions yet">Add a <code>dimensions</code> list to finops.config.json (for example a Customer dimension that maps account IDs to customers), or <Link href="/billing-centres?demo=1">view the demo</Link>.</Notice></main>
      </>
    );
  }

  const { centres, settings } = billingCentres(data, dim, month, demo);
  const total = centres.reduce((t, c) => t + c.base, 0);
  const rebill = centres.reduce((t, c) => t + c.rebill, 0);
  const last = centres.reduce((t, c) => t + c.last, 0);
  const isCurrent = month === a.thisMonth;
  const forecast = isCurrent ? centres.reduce((t, c) => t + (c.forecast ?? 0), 0) : null;
  const { series } = toSeries(centreTrend(data, dim, months, demo), months, 7);
  const unassigned = centres.find((c) => c.value === (dim.default ?? "Unassigned"));
  const q = (extra: Record<string, string | undefined>) => href("/billing-centres", demo, { dim: dim.name, month, ...extra });

  return (
    <>
      <Header title="Billing centres" sub={`Cost by ${dim.name} with markup for rebilling. Rules live in finops.config.json → dimensions; markup in → billing.`} path="/billing-centres" demo={demo} updated={data.fetchedAt}>
        <a className="btn" href={href("/api/billing", demo, { dim: dim.name, month, format: "xlsx" })}>⇩ Invoice lines (Excel)</a>
        <a className="btn" href={href("/api/billing", demo, { dim: dim.name, month })}>⇩ CSV</a>
      </Header>
      <main>
        <Card>
          <div className="trend-controls" style={{ marginBottom: 0 }}>
            <div className="seg" role="group" aria-label="Dimension">
              {dims.map((d) => <Link key={d.name} className={`btn${d.name === dim.name ? " primary" : ""}`} href={href("/billing-centres", demo, { dim: d.name, month })}>{d.name}</Link>)}
            </div>
            <div className="seg" role="group" aria-label="Month">
              {months.map((m) => <Link key={m} className={`btn${m === month ? " primary" : ""}`} href={q({ month: m })}>{m}{m === a.thisMonth ? " (MTD)" : ""}</Link>)}
            </div>
          </div>
        </Card>
        {unassigned && unassigned.base > 0 && <Notice tone="warn" title={`${usd(unassigned.base)} is not assigned to any ${dim.name}`}>Add rules for these accounts or services in finops.config.json → dimensions: {unassigned.accounts.slice(0, 6).map((x) => x.name).join(", ")}{unassigned.accounts.length > 6 ? "…" : ""}.</Notice>}
        <div className="tiles">
          <Tile hero label={`Cost, ${month}${isCurrent ? " (month to date)" : ""}`} value={usd(total)} sub={`${centres.length} ${dim.name.toLowerCase()} values · ${settings.includeTax ? "incl." : "excl."} tax, ${settings.includeCredits ? "incl." : "excl."} credits`} />
          <Tile label="To rebill (with markup)" value={usd(rebill)} sub={`Markup ${usd(rebill - total)}`} tone={rebill > total ? "good" : undefined} />
          <Tile label={isCurrent ? "Forecast month end" : "Previous month"} value={usd(isCurrent ? forecast : last)} sub={isCurrent ? "Cost before markup" : ""} />
          <Tile label="Change vs previous month" value={<span className={changeClass(last ? (isCurrent ? (forecast ?? 0) : total) / last - 1 : null)}>{signedPct(last ? (isCurrent ? (forecast ?? 0) : total) / last - 1 : null)}</span>} sub={isCurrent ? "Forecast vs last month" : `vs ${usd(last)}`} />
        </div>
        <Card title={`Monthly cost by ${dim.name}`} hint="Hover a month for every value.">
          <StackedBars labels={months} series={series} height={230} />
        </Card>
        <Card title={`${dim.name} statement, ${month}`} hint="Click a row for its accounts and services. Markup applies to usage, never to tax.">
          <div className="tablewrap"><table>
            <thead><tr><th>{dim.name}</th><th className="num">Accounts</th><th className="num">Usage</th><th className="num">Credits</th><th className="num">Tax</th><th className="num">Cost</th><th className="num">Markup</th><th className="num">To rebill</th><th className="num">{isCurrent ? "Forecast" : "Prev. month"}</th><th>Share</th></tr></thead>
            <tbody>
              {centres.map((c) => (
                <tr key={c.value}>
                  <td>
                    <details>
                      <summary><b>{c.value}</b></summary>
                      <div className="small" style={{ marginTop: 6 }}>
                        {c.accounts.map((x) => <div key={x.id}><Link href={href("/accounts", demo, { id: x.id })}>{x.name}</Link> <span className="muted mono">{x.id}</span> · {usd(x.cost)}</div>)}
                        <div className="muted" style={{ marginTop: 4 }}>Top services: {c.services.slice(0, 5).map((s) => `${s.service} ${usd(s.cost)}`).join(" · ")}</div>
                      </div>
                    </details>
                  </td>
                  <td className="num">{c.accounts.length}</td>
                  <td className="num">{usd(c.usage)}</td>
                  <td className="num good-text">{c.credits ? usd(c.credits) : "-"}</td>
                  <td className="num muted">{c.tax ? usd(c.tax) : "-"}</td>
                  <td className="num"><b>{usd(c.base)}</b></td>
                  <td className="num">{c.markupPct ? `${c.markupPct}% · ${usd(c.markup)}` : "-"}</td>
                  <td className="num"><b>{usd(c.rebill)}</b></td>
                  <td className="num muted">{usd(isCurrent ? c.forecast : c.last)}</td>
                  <td style={{ width: "10%" }}><div className="bar"><span style={{ width: `${total ? Math.max(0, Math.min(100, (c.base / total) * 100)) : 0}%` }} /></div></td>
                </tr>
              ))}
              {!centres.length && <tr><td colSpan={10} className="muted">No cost in {month}.</td></tr>}
              {centres.length > 0 && <tr className="total"><td><b>Total</b></td><td /><td className="num">{usd(centres.reduce((t, c) => t + c.usage, 0))}</td><td className="num">{usd(centres.reduce((t, c) => t + c.credits, 0))}</td><td className="num">{usd(centres.reduce((t, c) => t + c.tax, 0))}</td><td className="num"><b>{usd(total)}</b></td><td className="num">{usd(rebill - total)}</td><td className="num"><b>{usd(rebill)}</b></td><td className="num muted">{usd(isCurrent ? forecast : last)}</td><td /></tr>}
            </tbody>
          </table></div>
        </Card>
        <p className="small muted">Explore the same grouping by day, service or region in <Link href={href("/explorer", demo, { dim: `rule:${dim.name}` })}>Cost Explorer</Link>.</p>
      </main>
    </>
  );
}
