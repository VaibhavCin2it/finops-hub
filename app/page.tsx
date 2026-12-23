import Link from "next/link";
import { getCosts, accountName } from "@/lib/costs";
import { analyse } from "@/lib/analytics";
import { detectAnomalies } from "@/lib/anomalies";
import { hubRecommendations, wasteScan } from "@/lib/optimize";
import { awsBudgets } from "@/lib/governance";
import { within, toSeries, lastDays } from "@/lib/within";
import { ACTION_LABEL } from "@/lib/labels";
import { CompositionBar, Sparkline } from "./components/charts";
import { TrendExplorer } from "./components/trend";
import { Header, Tile, Card, Status, Notice, Errors, usd, pct, signedPct, changeClass, href, type PageProps, type Tone } from "./components/ui";

export const dynamic = "force-dynamic";

export default async function Overview({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const force = sp.refresh === "1";
  const data = await getCosts({ demo, force });
  const a = analyse(data);
  const [recs, waste, budgets] = await Promise.all([
    within(hubRecommendations({ demo, force }), 7000),
    within(wasteScan({ demo, force }), 7000),
    within(awsBudgets({ demo, force }), 5000),
  ]);
  const anomalies = detectAnomalies(data.dailySvc, (id) => accountName(data, id));
  const open = anomalies.filter((x) => x.open);

  // Start the chart at the first day with data (a new bill export has only the current month).
  const firstDay = data.dailySvc.reduce((m, r) => (r.day < m ? r.day : m), "9999");
  const all90 = lastDays(90);
  const days = all90.filter((d) => d >= firstDay).length >= 14 ? all90.filter((d) => d >= firstDay) : all90.slice(-14);
  const trendLabels = lastDays(95).filter((d) => d >= firstDay);
  const svcRows = data.dailySvc.map((r) => ({ period: r.day, key: r.service, cost: r.cost }));
  const { series } = toSeries(svcRows, trendLabels, 7);
  const last30 = data.daily.filter((d) => d.day >= all90[60]).reduce((t, d) => t + d.cost, 0);
  const prev30 = data.daily.filter((d) => d.day >= all90[30] && d.day < all90[60]).reduce((t, d) => t + d.cost, 0);

  const savings = (recs?.recs ?? []).reduce((t, r) => t + Math.max(0, r.savings), 0);
  const wasteMonthly = (waste?.items ?? []).reduce((t, w) => t + w.monthly, 0);
  const overBudgets = (budgets?.budgets ?? []).filter((b) => (b.forecast ?? b.actual) > b.limit);
  const failed = data.sources.filter((s) => !s.ok);
  const scansNeedSetup = !!recs && !!waste && !recs.recs.length && !waste.items.length && (recs.errors.length > 0 || !recs.enrolled) && waste.errors.length > 0;

  type Item = { tone: Tone; tag: string; text: string; link: string; value?: number };
  const attention: Item[] = [
    ...open.slice(0, 4).map((x) => ({ tone: (x.severity === "critical" ? "bad" : x.severity === "serious" ? "serious" : "warn") as Tone, tag: "Anomaly", text: `${x.service} on ${x.day}: ${usd(x.cost)} vs usual ${usd(x.expected)} (${x.account})`, link: "/anomalies", value: x.impact })),
    ...a.accounts.filter((x) => x.status === "Over budget" || x.status === "At risk").map((x) => ({ tone: (x.status === "Over budget" ? "bad" : "warn") as Tone, tag: x.status, text: `${x.name}: forecast ${usd(x.forecast)} vs budget ${usd(x.budget)}`, link: "/budgets", value: x.forecast - (x.budget ?? 0) })),
    ...overBudgets.map((b) => ({ tone: "warn" as Tone, tag: "AWS Budget", text: `${b.name}: forecast ${usd(b.forecast ?? b.actual)} vs limit ${usd(b.limit)}`, link: "/budgets", value: (b.forecast ?? b.actual) - b.limit })),
    ...(recs?.recs ?? []).slice(0, 3).map((r) => ({ tone: "info" as Tone, tag: "Savings", text: `${ACTION_LABEL[r.action] ?? r.action}: ${r.recommended}${r.resourceId && r.resourceId !== "-" ? ` (${r.resourceId})` : ""}`, link: "/recommendations", value: r.savings })),
    ...(waste?.items ?? []).slice(0, 3).map((w) => ({ tone: "info" as Tone, tag: "Waste", text: `${w.kind} ${w.name || w.resourceId} (${w.region})`, link: "/waste", value: w.monthly })),
  ];

  return (
    <>
      <Header title="Executive overview" sub="Month to date, forecast and what needs attention across every account" path="/" demo={demo} updated={data.fetchedAt}>
        <a className="btn" href={href("/api/excel", demo)}>⇩ Excel pack</a>
      </Header>
      <main>
        <Errors errors={failed.map((s) => ({ what: `Billing source ${s.name}`, account: s.accountId, error: s.error ?? "" }))} />
        {failed.length > 0 && <Notice tone="info">While you fix this, <Link href="/?demo=1">view every page with demo data</Link>.</Notice>}
        {data.sources.filter((s) => s.note).map((s) => <Notice key={s.accountId} tone="warn">{s.note}</Notice>)}

        <div className="tiles">
          <Tile hero label="Month to date" value={usd(a.totals.mtd)} sub={`Day ${a.elapsed} of ${a.daysInMonth} · ${a.thisMonth}`} />
          <Tile label="Forecast month end" value={usd(a.totals.forecast)} sub={<span className={changeClass(a.totals.mom)}>{signedPct(a.totals.mom)} vs last month</span>} />
          <Tile label="30-day run rate" value={usd(last30)} sub={<span className={changeClass(prev30 ? last30 / prev30 - 1 : null)}>{prev30 ? `${signedPct(last30 / prev30 - 1)} vs prior 30 days` : "Prior 30 days not available"}</span>} />
          <Tile label="Last month" value={usd(a.totals.last)} sub={a.totals.last ? a.lastMonth : `${a.lastMonth} · not in the bill export`} />
          {scansNeedSetup
            ? <Tile label="Savings available" value="Setup needed" sub={<Link href="/recommendations">Update the AWS stack (v4) and enable Cost Optimization Hub</Link>} />
            : <Tile label="Savings available" value={recs || waste ? usd(savings + wasteMonthly) : "…"} tone={savings + wasteMonthly > 0 ? "good" : undefined}
                sub={recs || waste ? `${usd(savings)} recommendations + ${usd(wasteMonthly)} waste / month` : "Scanning; refresh in a minute"} />}
          <Tile label="Open anomalies" value={open.length} tone={open.length ? "bad" : "good"} sub="Last 7 days, by service" />
        </div>

        <Card title="Daily spend" hint="Pick a range and view; click a service to hide it, double-click to see only that one. Hover a day for the breakdown. Tax and credits excluded.">
          <TrendExplorer labels={trendLabels} series={series} defaultRange={Math.min(30, Math.max(14, days.length))} />
        </Card>
        <div className="grid2e">
          <Card title="Needs attention" hint="Anomalies, budgets forecast to overrun and the biggest savings.">
            {attention.length ? (
              <table>
                <tbody>
                  {attention.slice(0, 10).map((x, i) => (
                    <tr key={i}>
                      <td style={{ width: 110 }}><Status tone={x.tone}>{x.tag}</Status></td>
                      <td><Link href={href(x.link, demo)}>{x.text}</Link></td>
                      <td className="num">{x.value != null ? usd(x.value) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="muted">Nothing needs attention. 🎉</p>}
          </Card>
          <div>
            <Card title="This month by charge type" hint="Commitments are Savings Plans and Reserved Instance fees.">
              <CompositionBar parts={["Usage", "Commitments", "Support & fees", "Tax"].map((k) => ({ key: k, value: Math.max(0, a.byGroup[k] ?? 0) }))} />
              <p className="small muted" style={{ marginTop: 14 }}>Credits &amp; discounts this month: <b className="good-text">{usd(Math.abs(a.totals.credits))}</b></p>
            </Card>
            <Card title="Top services this month" hint="Pace compares with the same share of last month, so it is fair mid-month.">
              <div className="tablewrap"><table>
                <thead><tr><th>Service</th><th className="num">Month to date</th><th>Share</th><th className="num">Pace vs last month</th></tr></thead>
                <tbody>
                  {a.topServices.slice(0, 10).map((s) => {
                    const ch = s.last ? s.cost / ((s.last * a.elapsed) / a.daysInMonth) - 1 : null;
                    return (
                      <tr key={s.service}>
                        <td><Link href={href("/explorer", demo, { dim: "usage_type", service: s.service })}>{s.service}</Link></td>
                        <td className="num">{usd(s.cost)}</td>
                        <td style={{ width: "30%" }}><div className="bar"><span style={{ width: `${Math.min(100, s.share * 100)}%` }} /></div></td>
                        <td className={`num ${changeClass(ch)}`}>{signedPct(ch)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
            </Card>
          </div>
        </div>

        <Card title="Accounts" hint="Budgets per account live in finops.config.json. Forecast = month to date + 7-day average × days left.">
          <div className="tablewrap"><table>
            <thead><tr><th>Account</th><th>Owner</th><th className="num">Month to date</th><th className="num">Forecast</th><th className="num">Last month</th><th className="num">Change</th><th className="num">Budget</th><th>Status</th><th>Trend</th></tr></thead>
            <tbody>
              {a.accounts.map((r) => (
                <tr key={r.id}>
                  <td><Link href={href("/accounts", demo, { id: r.id })}><b>{r.name}</b></Link><div className="muted small">{r.id}</div></td>
                  <td>{r.owner ?? "-"}</td>
                  <td className="num">{usd(r.mtd)}</td>
                  <td className="num">{usd(r.forecast)}</td>
                  <td className="num muted">{usd(r.last)}</td>
                  <td className={`num ${changeClass(r.mom)}`}>{signedPct(r.mom)}</td>
                  <td className="num">{r.budget ? `${usd(r.budget)} · ${pct(r.forecast / r.budget)}` : "-"}</td>
                  <td><Status tone={r.status === "Over budget" ? "bad" : r.status === "At risk" ? "warn" : r.status === "On track" ? "good" : "neutral"}>{r.status}</Status></td>
                  <td><Sparkline values={[...r.trend.slice(0, -1).map((t) => t.cost), r.forecast]} /></td>
                </tr>
              ))}
              {!a.accounts.length && <tr><td colSpan={9} className="muted">No cost data yet. AWS delivers the first bill export within 24 hours of creating the stack. <Link href="/?demo=1">View demo data</Link>.</td></tr>}
            </tbody>
          </table></div>
        </Card>
      </main>
    </>
  );
}
