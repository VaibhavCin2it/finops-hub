import type { CostData, MonthRow, DayRow } from "./costs";
import type { AccountSettings } from "./config";

export const DEMO_SETTINGS: Record<string, AccountSettings> = {
  "100000000001": { name: "Production", owner: "Platform team", monthlyBudget: 6000 },
  "100000000002": { name: "Staging", owner: "Platform team", monthlyBudget: 1500 },
  "100000000003": { name: "Data platform", owner: "Data team", monthlyBudget: 2500 },
  "100000000004": { name: "Sandbox", owner: "Engineering", monthlyBudget: 450 },
};

// Realistic, deterministic sample data so you can see the dashboard before your first bill export arrives.
export function demoData(): CostData {
  let seed = 42;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const accounts = [
    { id: "100000000001", name: "Production", base: 4200 },
    { id: "100000000002", name: "Staging", base: 1300 },
    { id: "100000000003", name: "Data platform", base: 2600 },
    { id: "100000000004", name: "Sandbox", base: 380 },
  ];
  const services: [string, number][] = [
    ["AmazonEC2", 0.38], ["AmazonRDS", 0.18], ["AmazonS3", 0.09], ["AWSLambda", 0.05],
    ["AmazonCloudFront", 0.06], ["AmazonEKS", 0.08], ["AmazonCloudWatch", 0.04],
    ["AmazonDynamoDB", 0.05], ["AmazonBedrock", 0.04], ["AWSDataTransfer", 0.03],
  ];
  const now = new Date();
  const monthly: MonthRow[] = [];
  const daily: DayRow[] = [];
  for (let back = 5; back >= 0; back--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const month = d.toISOString().slice(0, 7);
    const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const daysSoFar = back === 0 ? Math.max(1, now.getUTCDate() - 1) : dim;
    for (const a of accounts) {
      const growth = 1 + (5 - back) * (a.name === "Data platform" ? 0.07 : 0.02);
      const monthTotal = (a.base * growth * daysSoFar) / dim;
      for (const [svc, share] of services) {
        const c = monthTotal * share * (0.85 + rnd() * 0.3);
        monthly.push({ account: a.id, month, service: svc, type: svc === "AmazonEC2" && a.name === "Production" ? "SavingsPlanCoveredUsage" : "Usage", cost: +c.toFixed(2) });
      }
      monthly.push({ account: a.id, month, service: "AmazonEC2", type: "SavingsPlanRecurringFee", cost: +(monthTotal * 0.06).toFixed(2) });
      monthly.push({ account: a.id, month, service: "AWSSupport", type: "Fee", cost: +(monthTotal * 0.03).toFixed(2) });
      monthly.push({ account: a.id, month, service: "Tax", type: "Tax", cost: +(monthTotal * 0.15).toFixed(2) });
      if (a.name === "Sandbox") monthly.push({ account: a.id, month, service: "Credits", type: "Credit", cost: -+(monthTotal * 0.4).toFixed(2) });
    }
  }
  for (let i = 60; i >= 1; i--) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    for (const a of accounts) {
      let c = (a.base / 30) * (0.9 + rnd() * 0.2) * (day.getUTCDay() % 6 === 0 ? 0.8 : 1);
      if (a.name === "Data platform" && i === 4) c *= 3.2; // a spike to show anomaly detection
      daily.push({ account: a.id, day: day.toISOString().slice(0, 10), cost: +c.toFixed(2) });
    }
  }
  return {
    monthly, daily, demo: true, fetchedAt: new Date().toISOString(),
    billNames: Object.fromEntries(accounts.map((a) => [a.id, a.name])),
    sources: [{ accountId: "demo", name: "Demo data", ok: true }],
  };
}
