import { getCosts } from "@/lib/costs";
import { analyse } from "@/lib/analytics";
import { config } from "@/lib/config";
import { accountName } from "@/lib/costs";
import { detectAnomalies } from "@/lib/anomalies";
import { hubRecommendations, wasteScan } from "@/lib/optimize";
import { within } from "@/lib/within";

export const dynamic = "force-dynamic";

const r2 = (n: number) => Math.round(n * 100) / 100;

// Machine-readable summary for automation (the GitHub daily report workflow reads this).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const data = await getCosts({ demo: url.searchParams.get("demo") === "1", force: url.searchParams.get("refresh") === "1" });
  const a = analyse(data);
  const demo = data.demo;
  const [recs, waste] = await Promise.all([within(hubRecommendations({ demo }), 15000), within(wasteScan({ demo }), 15000)]);
  const anomalies = detectAnomalies(data.dailySvc, (id) => accountName(data, id)).filter((x) => x.open);
  const body = {
    generatedAt: new Date().toISOString(),
    dataFetchedAt: data.fetchedAt,
    demo: data.demo,
    dashboardUrl: config.dashboardUrl || `${url.protocol}//${url.host}`,
    month: a.thisMonth,
    dayOfMonth: a.elapsed,
    daysInMonth: a.daysInMonth,
    sources: data.sources,
    totals: {
      monthToDate: r2(a.totals.mtd),
      forecast: r2(a.totals.forecast),
      lastMonth: r2(a.totals.last),
      budget: r2(a.totals.budget),
      credits: r2(a.totals.credits),
      changeVsLastMonth: a.totals.mom == null ? null : r2(a.totals.mom * 100),
    },
    accounts: a.accounts.map((x) => ({
      id: x.id, name: x.name, owner: x.owner, github: x.github, status: x.status,
      monthToDate: r2(x.mtd), forecast: r2(x.forecast), lastMonth: r2(x.last),
      budget: x.budget, budgetUsedPct: x.budget ? r2((x.mtd / x.budget) * 100) : null,
      changeVsLastMonth: x.mom == null ? null : r2(x.mom * 100),
      topServices: x.services.slice(0, 5).map((s) => ({ service: s.service, cost: r2(s.cost) })),
    })),
    topServices: a.topServices.slice(0, 10).map((s) => ({ service: s.service, cost: r2(s.cost), lastMonth: r2(s.last) })),
    spikes: a.anomalies.map((s) => ({ day: s.day, cost: r2(s.cost), usual: r2(s.expected), account: s.account })),
    anomalies: anomalies.map((x) => ({ day: x.day, service: x.service, account: x.account, cost: r2(x.cost), usual: r2(x.expected), impact: r2(x.impact), severity: x.severity })),
    savings: recs ? { monthly: r2(recs.recs.reduce((t, r) => t + Math.max(0, r.savings), 0)), count: recs.recs.length, top: recs.recs.slice(0, 5).map((r) => ({ action: r.action, resource: r.resourceId, recommended: r.recommended, monthly: r2(r.savings) })) } : null,
    waste: waste ? { monthly: r2(waste.items.reduce((t, w) => t + w.monthly, 0)), count: waste.items.length } : null,
  };
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}
