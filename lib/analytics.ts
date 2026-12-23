import type { CostData } from "./costs";
import { config } from "./config";
import { DEMO_SETTINGS } from "./demo";

export type ChargeGroup = "Usage" | "Commitments" | "Support & fees" | "Tax" | "Credits & discounts";

export function chargeGroup(type: string): ChargeGroup {
  if (type === "Tax") return "Tax";
  if (/Credit|Refund|Discount/i.test(type)) return "Credits & discounts";
  if (/RIFee|SavingsPlanRecurringFee|SavingsPlanUpfrontFee|SavingsPlanNegation/.test(type)) return "Commitments";
  if (type === "Fee") return "Support & fees";
  return "Usage";
}

export type Status = "Over budget" | "At risk" | "On track" | "No budget";

const ym = (back = 0) => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

export function analyse(data: CostData) {
  const thisMonth = ym(0), lastMonth = ym(1);
  const now = new Date();
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const dayOfMonth = now.getUTCDate();
  // Bill data lags about a day, so "elapsed" counts full days up to yesterday.
  const elapsed = Math.max(1, dayOfMonth - 1);
  const remaining = daysInMonth - elapsed;
  const months = Array.from({ length: config.monthsToShow }, (_, i) => ym(config.monthsToShow - 1 - i));

  const sum = (f: (r: (typeof data.monthly)[number]) => boolean) =>
    data.monthly.reduce((t, r) => (f(r) ? t + r.cost : t), 0);

  // ---- Per account ----
  const settings = data.demo ? DEMO_SETTINGS : config.accounts;
  const accountIds = [...new Set(data.monthly.map((r) => r.account))];
  const accounts = accountIds
    .filter((id) => !settings[id]?.hidden)
    .map((id) => {
      const s = settings[id] ?? {};
      const mtd = sum((r) => r.account === id && r.month === thisMonth);
      const last = sum((r) => r.account === id && r.month === lastMonth);
      const days = data.daily.filter((d) => d.account === id).sort((a, b) => a.day.localeCompare(b.day));
      const last7 = days.slice(-7);
      // Daily data excludes tax and fees; scale the run rate so the forecast covers the whole bill like month to date does.
      const dailyMtd = days.filter((d) => d.day.startsWith(thisMonth)).reduce((t, d) => t + d.cost, 0);
      const k = dailyMtd > 0 && mtd > 0 ? mtd / dailyMtd : 1;
      const avg7 = last7.length ? (last7.reduce((t, d) => t + d.cost, 0) / last7.length) * k : mtd / elapsed;
      const forecast = mtd + avg7 * remaining;
      const budget = s.monthlyBudget ?? null;
      const status: Status = !budget ? "No budget" : mtd > budget ? "Over budget" : forecast > budget ? "At risk" : "On track";
      const trend = months.map((m) => ({ month: m, cost: sum((r) => r.account === id && r.month === m) }));
      const servicesNow = groupBy(data.monthly.filter((r) => r.account === id && r.month === thisMonth && chargeGroup(r.type) !== "Tax" && chargeGroup(r.type) !== "Credits & discounts"), (r) => r.service);
      const servicesLast = groupBy(data.monthly.filter((r) => r.account === id && r.month === lastMonth && chargeGroup(r.type) !== "Tax" && chargeGroup(r.type) !== "Credits & discounts"), (r) => r.service);
      return {
        id, name: s.name ?? data.billNames[id] ?? id, owner: s.owner ?? null, github: s.github ?? [], budget, mtd, last, forecast, status,
        mom: last ? (forecast - last) / last : null,
        trend,
        services: Object.entries(servicesNow).map(([service, cost]) => ({ service, cost, last: servicesLast[service] ?? 0 })).sort((a, b) => b.cost - a.cost),
        dailyAvg: avg7,
      };
    })
    .sort((a, b) => b.mtd - a.mtd);

  const visible = new Set(accounts.map((a) => a.id));
  const vm = data.monthly.filter((r) => visible.has(r.account));
  const vd = data.daily.filter((r) => visible.has(r.account));

  // ---- Totals ----
  const mtd = accounts.reduce((t, a) => t + a.mtd, 0);
  const last = accounts.reduce((t, a) => t + a.last, 0);
  const forecast = accounts.reduce((t, a) => t + a.forecast, 0);
  const budget = accounts.reduce((t, a) => t + (a.budget ?? 0), 0);
  const credits = vm.filter((r) => r.month === thisMonth && chargeGroup(r.type) === "Credits & discounts").reduce((t, r) => t + r.cost, 0);

  // ---- Charge types this month ----
  const byGroup = groupBy(vm.filter((r) => r.month === thisMonth), (r) => chargeGroup(r.type));

  // ---- Top services across all accounts (excludes tax and credits) ----
  const isSpend = (r: { type: string }) => !["Tax", "Credits & discounts"].includes(chargeGroup(r.type));
  const svcNow = groupBy(vm.filter((r) => r.month === thisMonth && isSpend(r)), (r) => r.service);
  const svcLast = groupBy(vm.filter((r) => r.month === lastMonth && isSpend(r)), (r) => r.service);
  const topServices = Object.entries(svcNow)
    .map(([service, cost]) => ({ service, cost, last: svcLast[service] ?? 0, share: mtd ? cost / mtd : 0 }))
    .sort((a, b) => b.cost - a.cost);

  // ---- Monthly trend, stacked by top 5 services ----
  const top5 = Object.entries(groupBy(vm.filter(isSpend), (r) => r.service)).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([s]) => s);
  const monthlyStack = months.map((m) => {
    const rows = vm.filter((r) => r.month === m);
    const parts = top5.map((s) => ({ key: s, cost: rows.filter((r) => r.service === s && isSpend(r)).reduce((t, r) => t + r.cost, 0) }));
    const total = rows.reduce((t, r) => t + r.cost, 0);
    parts.push({ key: "Everything else", cost: Math.max(0, total - parts.reduce((t, p) => t + p.cost, 0)) });
    return { month: m, total, parts };
  });

  // ---- Daily totals + spike detection ----
  const dayTotals = Object.entries(groupBy(vd, (r) => r.day)).map(([day, cost]) => ({ day, cost })).sort((a, b) => a.day.localeCompare(b.day));
  const anomalies: { day: string; cost: number; expected: number; account: string }[] = [];
  dayTotals.forEach((d, i) => {
    const prev = dayTotals.slice(Math.max(0, i - 14), i);
    if (prev.length < 7) return;
    const mean = prev.reduce((t, p) => t + p.cost, 0) / prev.length;
    const sd = Math.sqrt(prev.reduce((t, p) => t + (p.cost - mean) ** 2, 0) / prev.length);
    if (d.cost > mean + 2.5 * sd && d.cost - mean > Math.max(5, mean * 0.2)) {
      const byAcct = vd.filter((r) => r.day === d.day).sort((a, b) => b.cost - a.cost)[0];
      anomalies.push({ day: d.day, cost: d.cost, expected: mean, account: accounts.find((a) => a.id === byAcct?.account)?.name ?? byAcct?.account ?? "-" });
    }
  });

  return {
    thisMonth, lastMonth, daysInMonth, elapsed,
    totals: { mtd, last, forecast, budget, credits, mom: last ? (forecast - last) / last : null },
    accounts, byGroup, topServices, monthlyStack, top5, dayTotals, anomalies,
    overCount: accounts.filter((a) => a.status === "Over budget").length,
    riskCount: accounts.filter((a) => a.status === "At risk").length,
  };
}

function groupBy<T>(rows: T[], key: (r: T & { cost?: number }) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows as (T & { cost: number })[]) out[key(r)] = (out[key(r)] ?? 0) + r.cost;
  return out;
}

export type Analysis = ReturnType<typeof analyse>;
