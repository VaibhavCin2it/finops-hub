import Link from "next/link";
import { getCosts, accountName } from "@/lib/costs";
import { detectAnomalies } from "@/lib/anomalies";
import { analyse } from "@/lib/analytics";
import { lastDays } from "@/lib/within";
import { DailyChart, LineChart } from "../components/charts";
import { Header, Card, Tile, Status, usd, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Anomalies({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const data = await getCosts({ demo, force: sp.refresh === "1" });
  const list = detectAnomalies(data.dailySvc, (id) => accountName(data, id));
  const open = list.filter((x) => x.open);
  const a = analyse(data);
  const days = lastDays(90);
  const tot = new Map<string, number>();
  for (const d of data.daily) tot.set(d.day, (tot.get(d.day) ?? 0) + d.cost);
  const daily = days.map((day) => ({ day, cost: tot.get(day) ?? 0 }));
  const spikeDays = new Set([...list.map((x) => x.day), ...a.anomalies.map((x) => x.day)]);
  const sel = sp.service ? list.find((x) => x.service === sp.service) : list[0];
  const svcSeries = sel ? days.map((day) => data.dailySvc.filter((r) => r.service === sel.service && r.day === day).reduce((t, r) => t + r.cost, 0)) : [];

  return (
    <>
      <Header title="Anomaly detection" sub="Built-in detection per service on the daily bill; AWS Cost Anomaly Detection (ML) emails alerts from the stack's free monitor" path="/anomalies" demo={demo} updated={data.fetchedAt} />
      <main>
        <div className="tiles">
          <Tile hero label="Open anomalies" value={open.length} sub="Last 7 days" />
          <Tile label="Cost impact (open)" value={usd(open.reduce((t, x) => t + x.impact, 0))} tone={open.length ? "bad" : "good"} sub="Above the usual daily cost" />
          <Tile label="Anomalies, 90 days" value={list.length} sub={`${list.filter((x) => x.severity === "critical").length} critical`} />
          <Tile label="Total-spend spikes" value={a.anomalies.length} sub="Whole-bill days far above the prior 14" />
        </div>
        <Card title="Daily spend, last 90 days" hint="Red: a day with at least one service anomaly or a whole-bill spike.">
          <DailyChart days={daily} spikes={spikeDays} />
        </Card>
        <div className="grid2">
          <Card title="Detected anomalies" hint="A service-day is flagged when cost > mean + 3σ of the previous 14 days and the jump is ≥ $10 and ≥ 25%.">
            <div className="tablewrap"><table>
              <thead><tr><th>Day</th><th>Service</th><th>Main account</th><th className="num">Cost</th><th className="num">Usual</th><th className="num">Impact</th><th>Severity</th></tr></thead>
              <tbody>
                {list.slice(0, 40).map((x, i) => (
                  <tr key={i} className={sel === x ? "selected" : ""}>
                    <td>{x.day}{x.open && <> <span className="pill info">open</span></>}</td>
                    <td><Link href={href("/anomalies", demo, { service: x.service })}>{x.service}</Link></td>
                    <td>{x.account}</td><td className="num">{usd(x.cost)}</td><td className="num muted">{usd(x.expected)}</td>
                    <td className="num bad-text">+{usd(x.impact)}</td>
                    <td><Status tone={x.severity === "critical" ? "bad" : x.severity === "serious" ? "serious" : "warn"}>{x.severity}</Status></td>
                  </tr>
                ))}
                {!list.length && <tr><td colSpan={7} className="muted">No anomalies in the last 90 days.</td></tr>}
              </tbody>
            </table></div>
          </Card>
          <Card title={sel ? `${sel.service}: daily cost` : "Service detail"} hint="Click a service in the table to see its 90 days.">
            {sel ? <LineChart labels={days} series={[{ key: sel.service, values: svcSeries }]} height={240} w={560} /> : <p className="muted">No anomaly selected.</p>}
            <p className="small muted">Alerts: the daily GitHub report posts anomalies to Slack / Teams when the webhook secrets are set (Reports &amp; alerts). AWS ML anomalies are emailed by the Cost Anomaly Detection monitor that the stack creates when you give it an alert email.</p>
          </Card>
        </div>
      </main>
    </>
  );
}
