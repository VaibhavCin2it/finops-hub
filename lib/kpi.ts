import "server-only";
import { config } from "./config";
import { getCosts, accountName } from "./costs";
import { allocationRows, commitmentRows, commitmentMetrics } from "./detail";
import { allocate } from "./allocation";
import { detectAnomalies, forecastAccuracy } from "./anomalies";
import { wasteScan, IDLE_KINDS } from "./optimize";
import { tagScan } from "./governance";
import { analyse } from "./analytics";
import { within } from "./within";
import { monthsBack } from "./periods";

export type Kpi = {
  key: string; name: string; description: string; value: number | null; display: string; target: string;
  met: boolean | null; trend: (number | null)[]; note?: string;
};

const pct = (n: number | null, d = 0) => (n == null ? "-" : `${(n * 100).toFixed(d)}%`);

export async function scorecard(opts: { demo?: boolean; force?: boolean } = {}): Promise<{ kpis: Kpi[]; months: string[] }> {
  const t = config.kpiTargets;
  const months = monthsBack(3);
  const [costs, alloc, commit, waste, tags] = await Promise.all([
    getCosts(opts), allocationRows(opts), commitmentRows(opts),
    within(wasteScan(opts), 20000), within(tagScan(opts), 20000),
  ]);
  const a = analyse(costs);
  const allocTrend = months.map((m) => allocate(alloc.rows, m).coverage);
  const cm = commitmentMetrics(commit.rows);
  const cmLast = cm.length > 1 && cm[cm.length - 1].coveredOnDemand + cm[cm.length - 1].uncoveredOnDemand < (cm[cm.length - 2].coveredOnDemand + cm[cm.length - 2].uncoveredOnDemand) * 0.2 ? cm[cm.length - 2] : cm[cm.length - 1];
  const fa = forecastAccuracy(costs.daily);
  const tagRate = tags && tags.resources.length ? tags.resources.filter((r) => !r.missing.length).length / tags.resources.length : null;
  const wasteOk = waste && !(waste.errors.length && !waste.items.length);
  const wasteMonthly = wasteOk ? waste.items.filter((w) => IDLE_KINDS.includes(w.kind)).reduce((s, w) => s + w.monthly, 0) : null;
  const spend = a.totals.forecast || a.totals.last;
  const wastePct = wasteMonthly != null && spend ? wasteMonthly / spend : null;
  const open = detectAnomalies(costs.dailySvc, (id) => accountName(costs, id)).filter((x) => x.open).length;
  const utilParts = [cmLast?.spUtilisation, cmLast?.riUtilisation].filter((v): v is number => v != null);
  const util = utilParts.length ? Math.min(...utilParts) : null;
  const ge = (v: number | null, x: number) => (v == null ? null : v >= x);

  const kpis: Kpi[] = [
    { key: "allocation", name: "Allocation coverage", description: `Share of spend with an owner (tag ${config.allocationTag} or a shared pool)`, value: allocTrend[2], display: pct(allocTrend[2]), target: `≥ ${pct(t.allocationCoverage)}`, met: ge(allocTrend[2], t.allocationCoverage), trend: allocTrend, note: alloc.status.available ? undefined : "Needs the detailed export" },
    { key: "tags", name: "Tag compliance", description: "Resources carrying every mandatory tag", value: tagRate, display: pct(tagRate), target: `≥ ${pct(t.tagCompliance)}`, met: ge(tagRate, t.tagCompliance), trend: [], note: !tags ? "Scan still running" : tags.errors.length && !tags.resources.length ? "Scan needs setup" : undefined },
    { key: "forecast", name: "Forecast accuracy", description: fa ? `Mid-month forecast for ${fa.month} vs actual` : "Mid-month forecast vs actual, last month", value: fa?.accuracy ?? null, display: pct(fa?.accuracy ?? null, 1), target: `≥ ${pct(t.forecastAccuracy)}`, met: ge(fa?.accuracy ?? null, t.forecastAccuracy), trend: [] },
    { key: "coverage", name: "Commitment coverage", description: "Eligible compute covered by Savings Plans / RIs", value: cmLast?.coverage ?? null, display: pct(cmLast?.coverage ?? null, 1), target: `${pct(t.commitmentCoverageMin)}–${pct(t.commitmentCoverageMax)}`, met: cmLast?.coverage == null ? null : cmLast.coverage >= t.commitmentCoverageMin && cmLast.coverage <= t.commitmentCoverageMax, trend: cm.map((x) => x.coverage) },
    { key: "utilisation", name: "Commitment utilisation", description: "Lowest of Savings Plans and RI utilisation", value: util, display: pct(util, 1), target: `≥ ${pct(t.commitmentUtilisation)}`, met: ge(util, t.commitmentUtilisation), trend: cm.map((x) => x.spUtilisation) },
    { key: "esr", name: "Effective savings rate", description: "Net commitment savings ÷ on-demand equivalent of eligible compute", value: cmLast?.esr ?? null, display: pct(cmLast?.esr ?? null, 1), target: `≥ ${pct(t.effectiveSavingsRate)}`, met: ge(cmLast?.esr ?? null, t.effectiveSavingsRate), trend: cm.map((x) => x.esr) },
    { key: "waste", name: "Waste", description: "Idle resources ÷ monthly spend", value: wastePct, display: pct(wastePct, 1), target: `< ${pct(t.wastePct)}`, met: wastePct == null ? null : wastePct < t.wastePct, trend: [], note: !waste ? "Scan still running" : wasteOk ? undefined : "Scan needs setup" },
    { key: "anomalies", name: "Open anomalies", description: "Service anomalies in the last 7 days", value: open, display: String(open), target: `≤ ${t.openAnomalies}`, met: open <= t.openAnomalies, trend: [] },
  ];
  return { kpis, months };
}
