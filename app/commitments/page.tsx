import { commitmentRows, commitmentMetrics } from "@/lib/detail";
import { hubRecommendations } from "@/lib/optimize";
import { config } from "@/lib/config";
import { Gauge, LineChart } from "../components/charts";
import { Header, Card, Tile, Notice, usd, pct, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Commitments({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const force = sp.refresh === "1";
  const [{ rows, status }, coh] = await Promise.all([commitmentRows({ demo, force }), hubRecommendations({ demo, force })]);
  const m = commitmentMetrics(rows);
  const cur = m[m.length - 1];
  const prev = m[m.length - 2];
  const t = config.kpiTargets;
  const buy = coh.recs.filter((r) => r.action === "PurchaseSavingsPlans" || r.action === "PurchaseReservedInstances");
  const shown = prev && cur && cur.coveredOnDemand + cur.uncoveredOnDemand < (prev.coveredOnDemand + prev.uncoveredOnDemand) * 0.2 ? prev : cur;

  return (
    <>
      <Header title="Commitments" sub="Savings Plans and Reserved Instances: utilisation, coverage, effective savings rate and what to buy next" path="/commitments" demo={demo} />
      <main>
        {!status.available && <Notice tone="warn" title="Commitment metrics need the detailed bill export">{status.error}</Notice>}
        <Notice tone="info">
          Computed from the bill (free) rather than the Cost Explorer API. Eligible compute = EC2, Fargate, Lambda, RDS, ElastiCache, Redshift and OpenSearch instance usage.
          ESR = (on-demand equivalent of covered usage − what you paid for it − unused commitment) ÷ on-demand equivalent of all eligible usage.
        </Notice>
        <div className="grid3" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
          <Card><Gauge value={shown?.spUtilisation ?? null} label="Savings Plans utilisation" band={[t.commitmentUtilisation, 1]} /></Card>
          <Card><Gauge value={shown?.riUtilisation ?? null} label="RI utilisation" band={[t.commitmentUtilisation, 1]} /></Card>
          <Card><Gauge value={shown?.coverage ?? null} label="Commitment coverage" band={[t.commitmentCoverageMin, t.commitmentCoverageMax]} /></Card>
          <Card><Gauge value={shown?.esr ?? null} label="Effective savings rate" band={[t.effectiveSavingsRate, 1]} /></Card>
        </div>
        <p className="muted small" style={{ marginTop: -8 }}>Gauges show {shown?.month ?? "-"}{shown !== cur ? " (last full month; this month has little data yet)" : ""}.</p>
        <div className="tiles">
          <Tile hero label={`Saved by commitments (${shown?.month ?? "-"})`} value={usd(shown?.savings)} sub="vs paying on-demand" />
          <Tile label="Unused commitment" value={usd(shown?.unused)} tone={shown && shown.unused > 0 ? "warn" : "good"} sub="Paid but not used" />
          <Tile label="Uncovered on-demand" value={usd(shown?.uncoveredOnDemand)} sub="Eligible usage at full price" />
          <Tile label="Buy recommendations" value={usd(buy.reduce((s, r) => s + r.savings, 0))} tone="good" sub={`${buy.length} from Cost Optimization Hub, per month`} />
        </div>
        <Card title="Trend, last 6 months">
          <LineChart labels={m.map((x) => x.month)} fmt={(n) => `${(n * 100).toFixed(0)}%`} height={230}
            series={[
              { key: "Coverage", values: m.map((x) => x.coverage) },
              { key: "SP utilisation", values: m.map((x) => x.spUtilisation) },
              { key: "ESR", values: m.map((x) => x.esr) },
            ]} />
        </Card>
        <div className="grid2">
          <Card title="By month">
            <div className="tablewrap"><table>
              <thead><tr><th>Month</th><th className="num">Covered (OD equiv.)</th><th className="num">Uncovered OD</th><th className="num">SP commitment</th><th className="num">RI commitment</th><th className="num">Unused</th><th className="num">Saved</th><th className="num">ESR</th></tr></thead>
              <tbody>
                {[...m].reverse().map((x) => (
                  <tr key={x.month}><td style={{ whiteSpace: "nowrap" }}>{x.month}</td><td className="num">{usd(x.coveredOnDemand)}</td><td className="num">{usd(x.uncoveredOnDemand)}</td><td className="num">{usd(x.spCommitment)}</td><td className="num">{usd(x.riCommitment)}</td><td className="num">{usd(x.unused)}</td><td className="num good-text">{usd(x.savings)}</td><td className="num">{pct(x.esr, 1)}</td></tr>
                ))}
                {!m.length && <tr><td colSpan={8} className="muted">No data yet.</td></tr>}
              </tbody>
            </table></div>
          </Card>
          <Card title="What to buy next" hint="Cost Optimization Hub purchase recommendations (look-back and term are AWS's defaults; change them in its preferences).">
            <table><tbody>
              {buy.map((r) => <tr key={r.id}><td><b>{r.action === "PurchaseSavingsPlans" ? "Savings Plan" : "Reserved Instances"}</b><div className="small">{r.recommended}</div></td><td className="num good-text">{usd(r.savings)}/mo</td></tr>)}
              {!buy.length && <tr><td className="muted">No purchase recommendations.</td></tr>}
            </tbody></table>
            <p className="small muted">Ladder purchases: buy part of the recommendation each month so commitments expire in steps.</p>
          </Card>
        </div>
      </main>
    </>
  );
}
