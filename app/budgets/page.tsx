import { getCosts } from "@/lib/costs";
import { analyse } from "@/lib/analytics";
import { awsBudgets } from "@/lib/governance";
import { allocationRows } from "@/lib/detail";
import { allocate } from "@/lib/allocation";
import { forecastWithInterval } from "@/lib/forecast";
import { monthProgress, thisMonth } from "@/lib/periods";
import { LineChart } from "../components/charts";
import { Header, Card, Tile, Status, UsageBar, Errors, usd, pct, type PageProps, type Tone } from "../components/ui";

export const dynamic = "force-dynamic";

const tone = (use: number | null): Tone => (use == null ? "neutral" : use > 1 ? "bad" : use > 0.8 ? "warn" : "good");
const label = (use: number | null) => (use == null ? "No budget" : use > 1 ? "Forecast over" : use > 0.8 ? "Over 80%" : "On track");

export default async function Budgets({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const force = sp.refresh === "1";
  const [data, aws, alloc] = await Promise.all([getCosts({ demo, force }), awsBudgets({ demo, force }), allocationRows({ demo, force })]);
  const a = analyse(data);
  const raw = forecastWithInterval(data.daily);
  // Daily data excludes tax and fees; scale it to the full bill so every page shows the same month to date.
  const k = raw.mtd > 0 && a.totals.mtd > 0 ? a.totals.mtd / raw.mtd : 1;
  const f = { ...raw, mtd: raw.mtd * k, forecast: raw.forecast * k, low: raw.low * k, high: raw.high * k, dailyMean: raw.dailyMean * k, cumulative: raw.cumulative.map((v) => v * k) };
  const prog = monthProgress();
  const totalBudget = a.accounts.reduce((t, x) => t + (x.budget ?? 0), 0);
  const cc = allocate(alloc.rows, thisMonth()).lines.filter((l) => l.budget);

  const labels = Array.from({ length: f.daysInMonth }, (_, i) => `Day ${i + 1}`);
  const fc = labels.map((_, i) => (i + 1 < f.elapsed ? null : i + 1 === f.elapsed ? f.mtd : f.mtd + f.dailyMean * (i + 1 - f.elapsed)));
  const series = [
    { key: "Actual (cumulative)", values: labels.map((_, i) => f.cumulative[i] ?? null) },
    { key: "Forecast", values: fc },
    { key: "80% high", values: labels.map((_, i) => (i + 1 < f.elapsed ? null : f.mtd + (f.high - f.mtd) * ((i + 1 - f.elapsed) / Math.max(1, f.daysLeft)))) },
  ];
  // An AWS budget covers one account (or a filter), so it is not a limit for total spend: only draw
  // the line from the account budgets, which together cover the whole bill.
  const budgetLine = totalBudget || null;

  return (
    <>
      <Header title="Budgets & forecasts" sub="Month-end forecast with an 80% interval, against account, cost-centre and AWS Budgets limits" path="/budgets" demo={demo} updated={data.fetchedAt} />
      <main>
        <Errors errors={aws.errors} />
        <div className="tiles">
          <Tile hero label="Month to date" value={usd(f.mtd)} sub={`Day ${f.elapsed} of ${f.daysInMonth}`} />
          <Tile label="Forecast month end" value={usd(f.forecast)} sub={`80% interval ${usd(f.low)} – ${usd(f.high)}`} />
          <Tile label="Daily run rate" value={usd(f.dailyMean)} sub="7-day average, incl. tax and fees" />
          <Tile label="Total of account budgets" value={totalBudget ? usd(totalBudget) : "-"} tone={totalBudget ? (f.forecast > totalBudget ? "bad" : "good") : undefined}
            sub={totalBudget ? `Forecast uses ${pct(f.forecast / totalBudget)}` : "Set monthlyBudget per account in finops.config.json"} />
          <Tile label="Budgets at risk" value={a.overCount + a.riskCount + aws.budgets.filter((b) => (b.forecast ?? b.actual) > b.limit).length} tone={a.overCount ? "bad" : "good"} sub="Accounts + AWS Budgets" />
        </div>

        <Card title={`Burn-up for ${f.month}`} hint={budgetLine ? `Dashed line: total of account budgets ${usd(budgetLine)}.` : "No limit line: set monthlyBudget per account in finops.config.json, or create budgets from the Action Center."}>
          <LineChart labels={labels} series={series} height={240} target={budgetLine ? { value: budgetLine, label: `Budget ${usd(budgetLine)}` } : undefined} />
        </Card>

        <Card title="Account budgets" hint="Status uses the forecast: over 80% of budget is a warning, over 100% is critical.">
          <div className="tablewrap"><table>
            <thead><tr><th>Account</th><th>Owner</th><th className="num">Month to date</th><th className="num">Forecast</th><th className="num">Budget</th><th>Forecast use</th><th>Status</th></tr></thead>
            <tbody>
              {a.accounts.map((x) => {
                const use = x.budget ? x.forecast / x.budget : null;
                return (
                  <tr key={x.id}>
                    <td><b>{x.name}</b><div className="muted small">{x.id}</div></td><td>{x.owner ?? "-"}</td>
                    <td className="num">{usd(x.mtd)}</td><td className="num">{usd(x.forecast)}</td><td className="num">{usd(x.budget)}</td>
                    <td style={{ minWidth: 150 }}><UsageBar value={use} tone={use == null ? undefined : use > 1 ? "bad" : use > 0.8 ? "warn" : "good"} /></td>
                    <td><Status tone={tone(use)}>{label(use)}</Status></td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </Card>

        <div className="grid2e">
          <Card title="AWS Budgets" hint="Read from AWS Budgets (free). Create budgets and alerts in the Billing console.">
            <table>
              <thead><tr><th>Budget</th><th className="num">Actual</th><th className="num">Forecast</th><th className="num">Limit</th><th>Status</th></tr></thead>
              <tbody>
                {aws.budgets.map((b) => {
                  const use = b.limit ? (b.forecast ?? b.actual) / b.limit : null;
                  return <tr key={b.account + b.name}><td>{b.name}<div className="muted small">{b.period.toLowerCase()}</div></td><td className="num">{usd(b.actual)}</td><td className="num">{usd(b.forecast)}</td><td className="num">{usd(b.limit)}</td><td><Status tone={tone(use)}>{label(use)}</Status></td></tr>;
                })}
                {!aws.budgets.length && <tr><td colSpan={5} className="muted">No cost budgets in AWS Budgets.</td></tr>}
              </tbody>
            </table>
          </Card>
          <Card title="Cost-centre budgets" hint="From costCentres[…].monthlyBudget; forecast = month to date ÷ month elapsed.">
            <table>
              <thead><tr><th>Cost centre</th><th className="num">Month to date</th><th className="num">Forecast</th><th className="num">Budget</th><th>Status</th></tr></thead>
              <tbody>
                {cc.map((l) => {
                  const fcst = l.total / prog.fraction;
                  const use = l.budget ? fcst / l.budget : null;
                  return <tr key={l.cc}><td>{l.cc}<div className="muted small">{l.name}</div></td><td className="num">{usd(l.total)}</td><td className="num">{usd(fcst)}</td><td className="num">{usd(l.budget)}</td><td><Status tone={tone(use)}>{label(use)}</Status></td></tr>;
                })}
                {!cc.length && <tr><td colSpan={5} className="muted">No cost-centre budgets set.</td></tr>}
              </tbody>
            </table>
          </Card>
        </div>
      </main>
    </>
  );
}
