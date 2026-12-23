import Link from "next/link";
import { getCosts, accountName } from "@/lib/costs";
import { analyse } from "@/lib/analytics";
import { aiModels, isAi } from "@/lib/ai";
import { toSeries, lastDays } from "@/lib/within";
import { TrendExplorer } from "../components/trend";
import { Header, Tile, Card, Notice, usd, signedPct, changeClass, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

const fmtAmount = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : n.toFixed(0));

export default async function AiCosts({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const force = sp.refresh === "1";
  const [data, models] = await Promise.all([getCosts({ demo, force }), aiModels({ demo, force })]);
  const a = analyse(data);
  const aiMonthly = data.monthly.filter((r) => isAi(r.service) && r.type !== "Tax" && !/Credit|Refund/.test(r.type));
  const mtd = aiMonthly.filter((r) => r.month === a.thisMonth).reduce((t, r) => t + r.cost, 0);
  const last = aiMonthly.filter((r) => r.month === a.lastMonth).reduce((t, r) => t + r.cost, 0);
  const aiDaily = data.dailySvc.filter((r) => isAi(r.service));
  const firstDay = aiDaily.reduce((m, r) => (r.day < m ? r.day : m), "9999");
  const labels = lastDays(95).filter((d) => d >= firstDay);
  const { series } = toSeries(aiDaily.map((r) => ({ period: r.day, key: r.service, cost: r.cost })), labels, 6);
  const last7 = lastDays(7).map((d) => aiDaily.filter((r) => r.day === d).reduce((t, r) => t + r.cost, 0));
  const forecast = mtd + (last7.reduce((t, v) => t + v, 0) / 7) * (a.daysInMonth - a.elapsed);
  const share = a.totals.mtd ? mtd / a.totals.mtd : null;

  // Models (detailed export): this month
  const cur = models.rows.filter((r) => r.month === a.thisMonth);
  const byModel = new Map<string, { model: string; service: string; input: number; output: number; cache: number; other: number; inAmt: number; outAmt: number; cost: number }>();
  for (const r of cur) {
    const m = byModel.get(r.model) ?? { model: r.model, service: r.service, input: 0, output: 0, cache: 0, other: 0, inAmt: 0, outAmt: 0, cost: 0 };
    m.cost += r.cost;
    if (r.kind === "Input tokens") { m.input += r.cost; m.inAmt += r.amount; }
    else if (r.kind === "Output tokens") { m.output += r.cost; m.outAmt += r.amount; }
    else if (r.kind === "Cache") m.cache += r.cost;
    else m.other += r.cost;
    byModel.set(r.model, m);
  }
  const modelRows = [...byModel.values()].sort((x, y) => y.cost - x.cost);
  const modelTotal = modelRows.reduce((t, m) => t + m.cost, 0);
  const tokenCost = modelRows.reduce((t, m) => t + m.input + m.output, 0);
  const outShare = tokenCost ? modelRows.reduce((t, m) => t + m.output, 0) / tokenCost : null;

  const byAccount = new Map<string, { now: number; last: number }>();
  for (const r of aiMonthly) {
    const x = byAccount.get(r.account) ?? { now: 0, last: 0 };
    if (r.month === a.thisMonth) x.now += r.cost; else if (r.month === a.lastMonth) x.last += r.cost;
    byAccount.set(r.account, x);
  }
  const accounts = [...byAccount].filter(([, x]) => x.now || x.last).sort((p, q) => q[1].now - p[1].now);

  return (
    <>
      <Header title="AI & token costs" sub="Amazon Bedrock and other AI services: spend, models, input vs output tokens and who is using them" path="/ai-costs" demo={demo} updated={data.fetchedAt} />
      <main>
        <div className="tiles">
          <Tile hero label="AI spend, month to date" value={usd(mtd)} sub={share != null ? `${(share * 100).toFixed(1)}% of the bill` : a.thisMonth} />
          <Tile label="Forecast month end" value={usd(forecast)} sub={<span className={changeClass(last ? forecast / last - 1 : null)}>{signedPct(last ? forecast / last - 1 : null)} vs last month</span>} />
          <Tile label="Last month" value={usd(last)} sub={a.lastMonth} />
          <Tile label="Output share of token cost" value={outShare == null ? "-" : `${Math.round(outShare * 100)}%`} sub="Output tokens usually cost 4-5× input" />
          <Tile label="Top model" value={<span style={{ fontSize: 19, wordBreak: "break-word" }}>{modelRows[0]?.model ?? "-"}</span>} sub={modelRows[0] ? `${usd(modelRows[0].cost)} · ${modelTotal ? Math.round((modelRows[0].cost / modelTotal) * 100) : 0}% of model spend` : "Needs the detailed export"} />
        </div>

        <Card title="Daily AI spend" hint="By AI service. Click a service to hide it; switch to cumulative to see the month build up.">
          {series.length ? <TrendExplorer labels={labels} series={series} defaultRange={Math.min(30, Math.max(14, labels.length))} /> : <p className="muted">No AI service spend in the last 95 days.</p>}
        </Card>

        <Card title={`Models, ${a.thisMonth}`} hint="From the detailed bill export: usage types grouped by model. Amounts are in the units AWS bills for that model (usually tokens or 1,000 tokens).">
          {!models.status.available && <Notice tone="info">{models.status.error ?? "Needs the detailed bill export."}</Notice>}
          {models.status.available && (
            <div className="tablewrap"><table>
              <thead><tr><th>Model</th><th>Service</th><th className="num">Input</th><th className="num">Output</th><th className="num">Cache</th><th className="num">Other</th><th className="num">Total</th><th className="num">Input units</th><th className="num">Output units</th><th>Input / output cost</th></tr></thead>
              <tbody>
                {modelRows.map((m) => {
                  const tok = m.input + m.output;
                  return (
                    <tr key={m.model}>
                      <td><b>{m.model}</b></td><td className="muted">{m.service.replace("Amazon", "")}</td>
                      <td className="num">{m.input ? usd(m.input, 2) : "-"}</td><td className="num">{m.output ? usd(m.output, 2) : "-"}</td>
                      <td className="num">{m.cache ? usd(m.cache, 2) : "-"}</td><td className="num">{m.other ? usd(m.other, 2) : "-"}</td>
                      <td className="num"><b>{usd(m.cost, 2)}</b></td>
                      <td className="num muted">{m.inAmt ? fmtAmount(m.inAmt) : "-"}</td><td className="num muted">{m.outAmt ? fmtAmount(m.outAmt) : "-"}</td>
                      <td style={{ width: "14%" }}>{tok ? <div className="bar split" title={`Input ${Math.round((m.input / tok) * 100)}% · Output ${Math.round((m.output / tok) * 100)}%`}><span style={{ width: `${(m.input / tok) * 100}%` }} /><span className="b2" style={{ width: `${(m.output / tok) * 100}%` }} /></div> : <span className="muted small">-</span>}</td>
                    </tr>
                  );
                })}
                {!modelRows.length && <tr><td colSpan={10} className="muted">No AI model usage this month.</td></tr>}
              </tbody>
            </table></div>
          )}
          <p className="small muted">Cut token cost: route simple prompts to smaller models, cache long system prompts (prompt caching bills cache reads at a fraction of input), cap output length, and batch offline jobs (Bedrock batch inference is about half price).</p>
        </Card>

        <Card title="AI spend by account" hint="Usage, fees and commitments on AI services.">
          <div className="tablewrap"><table>
            <thead><tr><th>Account</th><th className="num">Month to date</th><th className="num">Last month</th></tr></thead>
            <tbody>
              {accounts.map(([id, x]) => <tr key={id}><td><Link href={href("/accounts", demo, { id })}>{accountName(data, id)}</Link> <span className="muted mono">{id}</span></td><td className="num">{usd(x.now)}</td><td className="num muted">{usd(x.last)}</td></tr>)}
              {!accounts.length && <tr><td colSpan={3} className="muted">No AI service spend yet.</td></tr>}
            </tbody>
          </table></div>
        </Card>
      </main>
    </>
  );
}
