import type { CostData, MonthRow, DaySvcRow } from "./costs";
import { sumDaily } from "./costs";
import type { AccountSettings } from "./config";

export const DEMO_SETTINGS: Record<string, AccountSettings> = {
  "100000000001": { name: "Production", owner: "Platform team", monthlyBudget: 6200 },
  "100000000002": { name: "Staging", owner: "Platform team", monthlyBudget: 1500 },
  "100000000003": { name: "Data platform", owner: "Data team", monthlyBudget: 2900 },
  "100000000004": { name: "Sandbox", owner: "Engineering", monthlyBudget: 450 },
};

export const DEMO_ACCOUNTS = [
  { id: "100000000001", name: "Production", base: 4200 },
  { id: "100000000002", name: "Staging", base: 1300 },
  { id: "100000000003", name: "Data platform", base: 2600 },
  { id: "100000000004", name: "Sandbox", base: 380 },
];

export const DEMO_SERVICES: [string, number][] = [
  ["AmazonEC2", 0.36], ["AmazonRDS", 0.17], ["AmazonS3", 0.08], ["AmazonEKS", 0.08], ["AWSLambda", 0.05],
  ["AmazonCloudFront", 0.06], ["AmazonDynamoDB", 0.05], ["AmazonBedrock", 0.05], ["AmazonCloudWatch", 0.04],
  ["AmazonVPC", 0.03], ["AWSDataTransfer", 0.03],
];

/** Deterministic pseudo-random generator so demo pages look the same on every load. */
export function rng(seed = 42) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

// Realistic, deterministic sample data so you can see every page before your first bill export arrives.
export function demoData(): CostData {
  const rnd = rng(42);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const first = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1);
  const all: DaySvcRow[] = [];
  for (let t = first; t < today; t += 864e5) {
    const d = new Date(t);
    const day = d.toISOString().slice(0, 10);
    const monthsAgo = (now.getUTCFullYear() - d.getUTCFullYear()) * 12 + now.getUTCMonth() - d.getUTCMonth();
    const daysAgo = Math.round((today - t) / 864e5);
    for (const a of DEMO_ACCOUNTS) {
      const growth = 1 + (12 - monthsAgo) * (a.name === "Data platform" ? 0.035 : 0.012);
      const weekend = d.getUTCDay() % 6 === 0 ? (a.name === "Staging" || a.name === "Sandbox" ? 0.55 : 0.85) : 1;
      for (const [svc, share] of DEMO_SERVICES) {
        let c = (a.base / 30) * growth * share * weekend * (0.9 + rnd() * 0.2);
        if (svc === "AmazonBedrock" && a.name === "Data platform" && daysAgo === 3) c *= 14;
        if (svc === "AmazonEC2" && a.name === "Staging" && (daysAgo === 19 || daysAgo === 18)) c *= 2.6;
        if (svc === "AWSDataTransfer" && a.name === "Production" && daysAgo === 41) c *= 4;
        all.push({ account: a.id, day, service: svc, cost: +c.toFixed(2) });
      }
    }
  }

  // Monthly rows from the same daily numbers, plus fees, commitments, tax and credits.
  const agg = new Map<string, number>();
  for (const r of all) {
    const k = `${r.account}|${r.day.slice(0, 7)}|${r.service}`;
    agg.set(k, (agg.get(k) ?? 0) + r.cost);
  }
  const monthly: MonthRow[] = [];
  const monthTotals = new Map<string, number>();
  for (const [k, cost] of agg) {
    const [account, month, service] = k.split("|");
    monthTotals.set(account + "|" + month, (monthTotals.get(account + "|" + month) ?? 0) + cost);
    if (service === "AmazonEC2" && account === "100000000001") {
      monthly.push({ account, month, service, type: "SavingsPlanCoveredUsage", cost: +(cost * 0.55).toFixed(2) });
      monthly.push({ account, month, service, type: "Usage", cost: +(cost * 0.45).toFixed(2) });
    } else {
      monthly.push({ account, month, service, type: "Usage", cost: +cost.toFixed(2) });
    }
  }
  for (const [k, total] of monthTotals) {
    const [account, month] = k.split("|");
    if (account === "100000000001") monthly.push({ account, month, service: "ComputeSavingsPlans", type: "SavingsPlanRecurringFee", cost: +(total * 0.07).toFixed(2) });
    monthly.push({ account, month, service: "AWSSupportBusiness", type: "Fee", cost: +(total * 0.03).toFixed(2) });
    monthly.push({ account, month, service: "Tax", type: "Tax", cost: +(total * 0.15).toFixed(2) });
    if (account === "100000000004") monthly.push({ account, month, service: "Credits", type: "Credit", cost: -+(total * 0.4).toFixed(2) });
  }

  const cutoff = new Date(today - 95 * 864e5).toISOString().slice(0, 10);
  const dailySvc = all.filter((r) => r.day >= cutoff);
  return {
    monthly, dailySvc, daily: sumDaily(dailySvc), demo: true, fetchedAt: new Date().toISOString(),
    billNames: Object.fromEntries(DEMO_ACCOUNTS.map((a) => [a.id, a.name])),
    sources: [{ accountId: "demo", name: "Demo data", ok: true }],
  };
}
