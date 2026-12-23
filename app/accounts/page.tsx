import Link from "next/link";
import { accountRegistry, type RegistryRow } from "@/lib/registry";
import { analyse } from "@/lib/analytics";
import { detectAnomalies } from "@/lib/anomalies";
import { accountName } from "@/lib/costs";
import { toSeries, lastDays } from "@/lib/within";
import { StackedBars, Sparkline } from "../components/charts";
import { Connection } from "../components/connection";
import { TrendExplorer } from "../components/trend";
import { Header, Tile, Card, Status, Notice, usd, signedPct, changeClass, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

const SHOW: Record<string, [string, (r: RegistryRow) => boolean]> = {
  all: ["All", () => true],
  spend: ["With spend", (r) => r.mtd > 0 || r.last > 0],
  gaps: ["Needs setup", (r) => r.billing.state !== "ok" || r.role.state !== "ok"],
};

export default async function Accounts({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const force = sp.refresh === "1";
  const reg = await accountRegistry({ demo, force });
  const one = sp.id ? reg.rows.find((r) => r.id === sp.id) : undefined;
  if (one) return <AccountDetail r={one} reg={reg} demo={demo} />;

  const show = SHOW[sp.show ?? "all"] ? sp.show ?? "all" : "all";
  const rows = reg.rows.filter(SHOW[show][1]);
  const total = reg.rows.reduce((t, r) => t + r.mtd, 0);
  const a = analyse(reg.data);
  const months = a.monthlyStack.map((m) => m.month);
  const monthRows = reg.data.monthly
    .filter((r) => r.type !== "Tax" && !/Credit|Refund/.test(r.type))
    .map((r) => ({ period: r.month, key: accountName(reg.data, r.account), cost: r.cost }));
  const { series } = toSeries(monthRows, months, 7);
  const costOk = reg.rows.filter((r) => r.billing.state === "ok").length;
  const roleOk = reg.rows.filter((r) => r.role.state === "ok").length;

  return (
    <>
      <Header title="AWS accounts" sub="Every registered account side by side: who owns it, whether it is connected, and what it costs" path="/accounts" demo={demo} updated={reg.data.fetchedAt}>
        <Link className="btn" href={href("/admin", demo)}>⚙ Register / connect</Link>
      </Header>
      <main>
        {reg.error && <Notice tone="warn">{reg.error}</Notice>}
        {reg.data.sources.filter((s) => !s.ok).map((s) => <Notice key={s.accountId} tone="bad" title={`Bill export in ${s.name} (${s.accountId}) could not be read`}>{s.error}</Notice>)}
        <div className="tiles">
          <Tile hero label="Accounts registered" value={reg.rows.length} sub={reg.org.orgId ? `Organization ${reg.org.orgId}` : "From finops.config.json and the bill"} />
          <Tile label="Cost data connected" value={`${costOk} of ${reg.rows.length}`} tone={costOk === reg.rows.length ? "good" : "warn"} sub={reg.sources.map((s) => s.scope === "organization" ? "Organization export" : s.name).join(", ") || "-"} />
          <Tile label="Scan role connected" value={`${roleOk} of ${reg.rows.length}`} tone={roleOk === reg.rows.length ? "good" : "warn"} sub="Waste, tags, rightsizing" />
          <Tile label="Month to date, all accounts" value={usd(total)} sub={`${reg.rows.filter((r) => r.mtd > 0).length} accounts with spend`} />
        </div>

        <Card title="Monthly cost by account" hint="Usage, fees and commitments; tax and credits excluded. Hover a month for every account.">
          {series.length ? <StackedBars labels={months} series={series} height={240} /> : <p className="muted">No cost data yet. Connect a bill export on the <Link href={href("/admin", demo)}>Register / connect</Link> page.</p>}
        </Card>

        <Card title="Accounts" hint={reg.fullEmails ? "Owner email from AWS Organizations or finops.config.json." : "Emails are partly hidden because this dashboard has no password. Set FINOPS_DASHBOARD_PASSWORD in Amplify to show them in full."}
          right={<div className="seg">{Object.entries(SHOW).map(([k, [label]]) => <Link key={k} className={`btn${k === show ? " primary" : ""}`} href={href("/accounts", demo, { show: k === "all" ? undefined : k })}>{label}</Link>)}</div>}>
          <div className="tablewrap"><table>
            <thead><tr><th>Account</th><th>Owner email</th><th>Connection</th><th className="num">Month to date</th><th className="num">Forecast</th><th className="num">Last month</th><th className="num">Change</th><th>Share</th><th>Trend</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const ch = r.last ? r.forecast / r.last - 1 : null;
                return (
                  <tr key={r.id}>
                    <td>
                      <Link href={href("/accounts", demo, { id: r.id })}><b>{r.name}</b></Link>
                      {r.isManagement && <> <span className="pill info">management</span></>}
                      {r.isHub && <> <span className="pill">hub</span></>}
                      <div className="muted small mono">{r.id}</div>
                    </td>
                    <td className="small">{r.email || <span className="muted">-</span>}</td>
                    <td><Connection r={r} /></td>
                    <td className="num">{usd(r.mtd)}</td>
                    <td className="num">{usd(r.forecast)}</td>
                    <td className="num muted">{usd(r.last)}</td>
                    <td className={`num ${changeClass(ch)}`}>{signedPct(ch)}</td>
                    <td style={{ width: "12%" }}><div className="bar"><span style={{ width: `${total ? Math.min(100, (r.mtd / total) * 100) : 0}%` }} /></div></td>
                    <td>{r.trend.some((v) => v > 0) ? <Sparkline values={r.trend} /> : <span className="muted small">-</span>}</td>
                  </tr>
                );
              })}
              {!rows.length && <tr><td colSpan={9} className="muted">No accounts match this filter.</td></tr>}
            </tbody>
          </table></div>
        </Card>
      </main>
    </>
  );
}

function AccountDetail({ r, reg, demo }: { r: RegistryRow; reg: Awaited<ReturnType<typeof accountRegistry>>; demo: boolean }) {
  const days = lastDays(95);
  const rows = reg.data.dailySvc.filter((d) => d.account === r.id).map((d) => ({ period: d.day, key: d.service, cost: d.cost }));
  const firstDay = rows.reduce((m, x) => (x.period < m ? x.period : m), "9999");
  const shown = days.filter((d) => d >= firstDay).length >= 14 ? days.filter((d) => d >= firstDay) : days.slice(-14);
  const { series } = toSeries(rows, days.filter((d) => d >= firstDay), 7);
  const a = analyse(reg.data);
  const acct = a.accounts.find((x) => x.id === r.id);
  const anomalies = detectAnomalies(reg.data.dailySvc.filter((d) => d.account === r.id), () => r.name).filter((x) => x.open);
  const ch = r.last ? r.forecast / r.last - 1 : null;

  return (
    <>
      <Header title={r.name} sub={`AWS account ${r.id}${r.email ? ` · ${r.email}` : ""}`} path="/accounts" demo={demo} updated={reg.data.fetchedAt}>
        <Link className="btn" href={href("/accounts", demo)}>← All accounts</Link>
      </Header>
      <main>
        <Card><Connection r={r} />
          {(r.billing.note || r.role.note) && <p className="small muted" style={{ marginTop: 8 }}>{[r.billing.note, r.role.note].filter(Boolean).join(" · ")}. {(r.billing.state !== "ok" || r.role.state !== "ok") && <Link href={href("/admin", demo, { account: r.id })}>How to connect →</Link>}</p>}
        </Card>
        <div className="tiles">
          <Tile hero label="Month to date" value={usd(r.mtd)} sub={a.thisMonth} />
          <Tile label="Forecast month end" value={usd(r.forecast)} sub={<span className={changeClass(ch)}>{signedPct(ch)} vs last month</span>} />
          <Tile label="Last month" value={usd(r.last)} sub={a.lastMonth} />
          <Tile label="Budget" value={r.budget ? usd(r.budget) : "None"} sub={r.budget ? `${Math.round((r.forecast / r.budget) * 100)}% forecast` : "Set monthlyBudget in finops.config.json"} tone={r.budget && r.forecast > r.budget ? "bad" : undefined} />
          <Tile label="Open anomalies" value={anomalies.length} tone={anomalies.length ? "bad" : "good"} sub="Last 7 days" />
        </div>
        <Card title="Daily spend" hint="Pick a range and view; click a service to hide it. Tax and credits excluded.">
          {series.length ? <TrendExplorer labels={days.filter((d) => d >= firstDay)} series={series} defaultRange={Math.min(30, Math.max(14, shown.length))} /> : <p className="muted">No daily cost data for this account yet.</p>}
        </Card>
        <div className="grid2e">
          <Card title="Top services this month">
            <div className="tablewrap"><table>
              <thead><tr><th>Service</th><th className="num">Month to date</th><th className="num">Last month</th></tr></thead>
              <tbody>
                {(acct?.services ?? []).slice(0, 12).map((s) => (
                  <tr key={s.service}>
                    <td><Link href={href("/explorer", demo, { account: r.id, service: s.service, dim: "usage_type" })}>{s.service}</Link></td>
                    <td className="num">{usd(s.cost)}</td><td className="num muted">{usd(s.last)}</td>
                  </tr>
                ))}
                {!acct?.services.length && <tr><td colSpan={3} className="muted">No spend this month.</td></tr>}
              </tbody>
            </table></div>
          </Card>
          <Card title="Open anomalies" hint="Service-days far above the previous 14 days.">
            {anomalies.length ? (
              <table><tbody>{anomalies.map((x, i) => (
                <tr key={i}><td>{x.day}</td><td>{x.service}</td><td className="num">{usd(x.cost)}</td><td className="num bad-text">+{usd(x.impact)}</td></tr>
              ))}</tbody></table>
            ) : <p className="muted">None in the last 7 days.</p>}
            <p className="small"><Link href={href("/explorer", demo, { account: r.id })}>Explore this account&apos;s costs →</Link></p>
          </Card>
        </div>
      </main>
    </>
  );
}
