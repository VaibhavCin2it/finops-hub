import { findDimension, compileDim } from "./dimensions";
import { demoData, rng, DEMO_ACCOUNTS } from "./demo";
import type { AllocRow, CommitRow, EksRow, ExplorerQuery, ExplorerRow } from "./detail";

const REGIONS = ["eu-west-1", "us-east-1", "af-south-1"];
const CC_BY_ACCOUNT: Record<string, [string, number][]> = {
  "100000000001": [["CC-100", 0.5], ["CC-200", 0.32], ["", 0.18]],
  "100000000002": [["CC-100", 0.45], ["CC-200", 0.3], ["", 0.25]],
  "100000000003": [["CC-300", 0.78], ["", 0.22]],
  "100000000004": [["CC-200", 0.3], ["", 0.7]],
};

/** Allocation rows derived from the demo bill, split across cost centres and regions. */
export function allocation(): AllocRow[] {
  const d = demoData();
  const rnd = rng(7);
  const out: AllocRow[] = [];
  const months = [...new Set(d.monthly.map((r) => r.month))].sort().slice(-3);
  for (const r of d.monthly) {
    if (!months.includes(r.month)) continue;
    const charge = r.type === "Tax" ? "Tax" : r.type === "Credit" ? "Credits" : r.type === "SavingsPlanRecurringFee" ? "Commitments" : r.type === "Fee" ? "Fees" : "Usage";
    if (charge !== "Usage") {
      out.push({ month: r.month, account: r.account, service: r.service, region: "", cc: "", charge, cost: r.cost, effective: charge === "Commitments" ? r.cost * 0.06 : r.cost });
      continue;
    }
    for (const [cc, share] of CC_BY_ACCOUNT[r.account] ?? [["", 1]]) {
      const region = REGIONS[Math.floor(rnd() * (r.account === "100000000003" ? 1 : 3))];
      const cost = r.cost * share;
      const effective = r.type === "SavingsPlanCoveredUsage" ? cost * 0.72 : cost;
      out.push({ month: r.month, account: r.account, service: r.service, region, cc, charge, cost, effective });
    }
  }
  return out;
}

export function commitments(): CommitRow[] {
  const d = demoData();
  const months = [...new Set(d.monthly.map((r) => r.month))].sort().slice(-6);
  const out: CommitRow[] = [];
  const z = { spEffective: 0, spCommitment: 0, spUsed: 0, riEffective: 0, riUnused: 0, riAmortUpfront: 0 };
  for (const month of months) {
    const ec2 = d.monthly.filter((r) => r.month === month && r.service === "AmazonEC2");
    const covered = ec2.filter((r) => r.type === "SavingsPlanCoveredUsage").reduce((t, r) => t + r.cost, 0);
    const uncovered = ec2.filter((r) => r.type === "Usage").reduce((t, r) => t + r.cost, 0)
      + d.monthly.filter((r) => r.month === month && (r.service === "AmazonRDS" || r.service === "AWSLambda")).reduce((t, r) => t + r.cost, 0) * 0.6;
    const commit = covered * 0.74;
    out.push({ month, type: "SavingsPlanCoveredUsage", eligible: true, unblended: covered, onDemand: covered, ...z, spEffective: covered * 0.7 });
    out.push({ month, type: "Usage", eligible: true, unblended: uncovered, onDemand: uncovered, ...z });
    out.push({ month, type: "SavingsPlanRecurringFee", eligible: false, unblended: commit, onDemand: 0, ...z, spCommitment: commit, spUsed: covered * 0.7 });
    const ri = 310;
    out.push({ month, type: "DiscountedUsage", eligible: true, unblended: 0, onDemand: ri / 0.62, ...z, riEffective: ri * 0.97 });
    out.push({ month, type: "RIFee", eligible: false, unblended: ri, onDemand: 0, ...z, riUnused: ri * 0.03 });
  }
  return out;
}

export function eks(): EksRow[] {
  const d = demoData();
  const out: EksRow[] = [];
  const months = [...new Set(d.monthly.map((r) => r.month))].sort().slice(-3);
  const clusters: [string, string, number][] = [["prod-main", "100000000001", 0.55], ["prod-batch", "100000000001", 0.2], ["staging", "100000000002", 0.6], ["analytics", "100000000003", 0.4]];
  for (const month of months) {
    for (const [cluster, acct, share] of clusters) {
      for (const svc of ["AmazonEC2", "AmazonEKS", "AmazonEBS", "AWSELB"]) {
        const base = d.monthly.filter((r) => r.month === month && r.account === acct && (r.service === "AmazonEC2" || r.service === "AmazonEKS")).reduce((t, r) => t + r.cost, 0);
        const f = svc === "AmazonEC2" ? 0.7 : svc === "AmazonEKS" ? 0.12 : svc === "AmazonEBS" ? 0.1 : 0.08;
        out.push({ month, cluster, service: svc, cost: base * share * f });
      }
    }
  }
  return out;
}

export function explorer(q: ExplorerQuery): ExplorerRow[] {
  const d = demoData();
  const name = (id: string) => DEMO_ACCOUNTS.find((a) => a.id === id)?.id ?? id;
  const rows: ExplorerRow[] = [];
  const ccOf = (account: string, i: number) => {
    const list = (CC_BY_ACCOUNT[account] ?? [["", 1]]);
    return list[i % list.length][0] || "(untagged)";
  };
  const rule = q.dim.startsWith("rule:") ? findDimension(q.dim.slice(5), true) : undefined;
  const ruleOf = rule ? compileDim(rule) : null;
  const keyOf = (account: string, service: string, i: number, type = "Usage") =>
    ruleOf ? ruleOf(account, service) : q.dim === "account" ? name(account) : q.dim === "region" ? REGIONS[i % 3] : q.dim === "charge_type" ? type
      : q.dim === "cost_centre" || q.dim === "tag" ? ccOf(account, i) : q.dim === "usage_type" ? `${service.replace("Amazon", "")}-Usage`
      : q.dim === "instance_type" ? (service === "AmazonEC2" ? ["m6i.large", "c6g.xlarge", "r6i.2xlarge"][i % 3] : "(not an instance)") : service;
  if (q.gran === "day") {
    const from = new Date(Date.now() - q.range * 864e5).toISOString().slice(0, 10);
    d.dailySvc.filter((r) => r.day >= from).forEach((r, i) => {
      if (q.filterService && r.service !== q.filterService) return;
      if (q.filterAccount && r.account !== q.filterAccount) return;
      rows.push({ period: r.day, key: keyOf(r.account, r.service, i), cost: r.cost });
    });
  } else {
    const months = [...new Set(d.monthly.map((r) => r.month))].sort().slice(-q.range);
    d.monthly.filter((r) => months.includes(r.month)).forEach((r, i) => {
      if (q.filterService && r.service !== q.filterService) return;
      if (q.filterAccount && r.account !== q.filterAccount) return;
      rows.push({ period: r.month, key: keyOf(r.account, r.service, i, r.type), cost: q.metric === "effective" && r.type === "SavingsPlanCoveredUsage" ? r.cost * 0.72 : r.cost });
    });
  }
  return rows;
}
