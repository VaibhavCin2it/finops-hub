import { getCosts, accountName } from "@/lib/costs";
import { analyse } from "@/lib/analytics";
import { allocationRows, commitmentRows, commitmentMetrics } from "@/lib/detail";
import { allocate, journal } from "@/lib/allocation";
import { detectAnomalies } from "@/lib/anomalies";
import { hubRecommendations, wasteScan } from "@/lib/optimize";
import { awsBudgets } from "@/lib/governance";
import { scorecard } from "@/lib/kpi";
import { config } from "@/lib/config";
import { within } from "@/lib/within";
import { monthsBack } from "@/lib/periods";
import { workbook, type Sheet } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

// Monthly FinOps pack: one workbook with every module's numbers.
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const demo = sp.get("demo") === "1";
  const months = monthsBack(3);
  const month = months.includes(sp.get("month") ?? "") ? sp.get("month")! : months[1];
  const opts = { demo };
  const [costs, alloc, commit, recs, waste, budgets, kpi] = await Promise.all([
    getCosts(opts), allocationRows(opts), commitmentRows(opts), within(hubRecommendations(opts), 20000),
    within(wasteScan(opts), 20000), within(awsBudgets(opts), 15000), scorecard(opts),
  ]);
  const a = analyse(costs);
  const name = (id: string) => accountName(costs, id);
  const al = allocate(alloc.rows, month);
  const anomalies = detectAnomalies(costs.dailySvc, name);
  const cm = commitmentMetrics(commit.rows);
  const monthTotal = (m: string, f: (r: (typeof costs.monthly)[number]) => boolean = () => true) => costs.monthly.filter((r) => r.month === m && f(r)).reduce((t, r) => t + r.cost, 0);
  const svcs = [...new Set(costs.monthly.filter((r) => months.includes(r.month)).map((r) => r.service))]
    .map((s) => [s, ...months.map((m) => monthTotal(m, (r) => r.service === s))] as [string, ...number[]])
    .sort((x, y) => (y[2] as number) - (x[2] as number));

  const sheets: Sheet[] = [
    {
      name: "Summary", title: `FinOps pack ${month}${demo ? " (demo data)" : ""}`,
      columns: [{ header: "Measure", width: 40 }, { header: "Value", width: 18, format: "num" }, { header: "Notes", width: 50 }],
      rows: [
        [`Spend ${month}`, monthTotal(month), "Unblended, all accounts"],
        [`Spend ${months[2]} to date`, a.totals.mtd, `Forecast month end ${a.totals.forecast.toFixed(2)}`],
        ["Allocation coverage", al.coverage, `Tag ${config.allocationTag} + shared pools`],
        ["Savings available / month (recommendations)", recs ? recs.recs.reduce((t, r) => t + Math.max(0, r.savings), 0) : null, recs ? "" : "Not available"],
        ["Waste / month", waste ? waste.items.reduce((t, w) => t + w.monthly, 0) : null, waste ? `${waste.items.length} resources` : "Not available"],
        ["Anomalies (90 days)", anomalies.length, `${anomalies.filter((x) => x.open).length} open`],
        ...kpi.kpis.map((k) => [`KPI: ${k.name}`, k.value, `${k.display} vs target ${k.target}: ${k.met === null ? "no data" : k.met ? "on target" : "OFF TARGET"}`] as (string | number | null)[]),
      ],
    },
    {
      name: "Accounts",
      columns: [{ header: "Account ID", width: 15 }, { header: "Name", width: 24 }, { header: "Owner", width: 18 }, ...months.map((m) => ({ header: m, width: 14, format: "money" as const })), { header: "Forecast", width: 14, format: "money" }, { header: "Budget", width: 14, format: "money" }, { header: "Status", width: 14 }],
      rows: a.accounts.map((x) => [x.id, x.name, x.owner ?? "", ...months.map((m) => monthTotal(m, (r) => r.account === x.id)), x.forecast, x.budget, x.status]),
    },
    { name: "Services", columns: [{ header: "Service", width: 30 }, ...months.map((m) => ({ header: m, width: 14, format: "money" as const }))], rows: svcs },
    {
      name: "Showback", title: `Showback by cost centre, ${month}`,
      columns: [{ header: "Cost centre", width: 14 }, { header: "Name", width: 22 }, { header: "Owner", width: 18 }, { header: "Direct", width: 14, format: "money" }, { header: "Shared", width: 14, format: "money" }, { header: "Total", width: 14, format: "money" }, { header: "Share", width: 10, format: "pct" }],
      rows: [...al.lines.map((l) => { const sh = Object.values(l.shared).reduce((t, v) => t + v, 0); return [l.cc, l.name, l.owner, l.direct, sh, l.total, al.total ? l.total / al.total : null]; }), ["UNALLOCATED", "Untagged", "", al.unallocated, 0, al.unallocated, al.total ? al.unallocated / al.total : null]],
    },
    {
      name: "Chargeback journal", title: `ERP journal ${month}`,
      columns: [{ header: "Company code", width: 13 }, { header: "GL account", width: 12 }, { header: "Cost centre", width: 15 }, { header: "Description", width: 46 }, { header: "Debit", width: 14, format: "money" }, { header: "Credit", width: 14, format: "money" }],
      rows: journal(al, config.clearingGlAccount).map((l) => [l.companyCode, l.glAccount, l.costCentre, l.description, l.debit || null, l.credit || null]),
    },
    {
      name: "Budgets",
      columns: [{ header: "Budget", width: 30 }, { header: "Source", width: 18 }, { header: "Actual", width: 14, format: "money" }, { header: "Forecast", width: 14, format: "money" }, { header: "Limit", width: 14, format: "money" }],
      rows: [...a.accounts.filter((x) => x.budget).map((x) => [x.name, "finops.config.json", x.mtd, x.forecast, x.budget]), ...(budgets?.budgets ?? []).map((b) => [b.name, "AWS Budgets", b.actual, b.forecast, b.limit])],
    },
    {
      name: "Recommendations",
      columns: [{ header: "Action", width: 22 }, { header: "Type", width: 22 }, { header: "Resource", width: 26 }, { header: "Account", width: 18 }, { header: "Region", width: 12 }, { header: "Now", width: 34 }, { header: "Recommended", width: 40 }, { header: "Savings / month", width: 15, format: "money" }, { header: "Effort", width: 10 }],
      rows: (recs?.recs ?? []).map((r) => [r.action, r.resourceType, r.resourceId, name(r.account), r.region, r.current, r.recommended, r.savings, r.effort]),
    },
    {
      name: "Waste",
      columns: [{ header: "Type", width: 22 }, { header: "Resource", width: 26 }, { header: "Name", width: 20 }, { header: "Account", width: 18 }, { header: "Region", width: 12 }, { header: "Detail", width: 40 }, { header: "Age (days)", width: 10, format: "int" }, { header: "Cost / month", width: 14, format: "money" }],
      rows: (waste?.items ?? []).map((w) => [w.kind, w.resourceId, w.name, name(w.account), w.region, w.detail, w.ageDays, w.monthly]),
    },
    {
      name: "Commitments",
      columns: [{ header: "Month", width: 10 }, { header: "Covered (OD equiv.)", width: 18, format: "money" }, { header: "Uncovered OD", width: 15, format: "money" }, { header: "Coverage", width: 11, format: "pct" }, { header: "SP utilisation", width: 14, format: "pct" }, { header: "RI utilisation", width: 14, format: "pct" }, { header: "Unused", width: 12, format: "money" }, { header: "Saved", width: 12, format: "money" }, { header: "ESR", width: 9, format: "pct" }],
      rows: cm.map((x) => [x.month, x.coveredOnDemand, x.uncoveredOnDemand, x.coverage, x.spUtilisation, x.riUtilisation, x.unused, x.savings, x.esr]),
    },
    {
      name: "Anomalies",
      columns: [{ header: "Day", width: 12 }, { header: "Service", width: 26 }, { header: "Account", width: 20 }, { header: "Cost", width: 12, format: "money" }, { header: "Usual", width: 12, format: "money" }, { header: "Impact", width: 12, format: "money" }, { header: "Severity", width: 10 }],
      rows: anomalies.map((x) => [x.day, x.service, x.account, x.cost, x.expected, x.impact, x.severity]),
    },
  ];
  const buf = workbook(sheets);
  return new Response(new Uint8Array(buf), {
    headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="finops-pack-${month}${demo ? "-demo" : ""}.xlsx"` },
  });
}
