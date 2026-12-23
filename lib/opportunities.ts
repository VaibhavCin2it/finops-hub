import "server-only";
import { getCosts, accountName } from "./costs";
import { analyse } from "./analytics";
import { detectAnomalies } from "./anomalies";
import { wasteScan, hubRecommendations, nonProdInstances, type ActionKind } from "./optimize";
import { tagScan, awsBudgets } from "./governance";
import { actionsStatus, CONFIRM, BUDGET_NAME } from "./actions";
import { config } from "./config";
import { within } from "./within";
import { ACTION_LABEL } from "./labels";

export type Category = "Waste" | "Rightsizing" | "Modernize" | "Commitments" | "Scheduling" | "Governance" | "Budgets" | "Anomalies";
export type Field = { name: string; label: string; placeholder?: string; value?: string; type?: "text" | "number" | "email" };
export type Opp = {
  id: string; category: Category; title: string; detail: string; account: string; accountName: string; region: string;
  resourceId: string; savings: number; effort: "Low" | "Medium" | "High"; risk: string;
  action?: { kind: ActionKind; label: string; confirm: string; fields?: Field[]; paramName?: string };
  link?: string; source: string;
};

const effortOf = (e: string): Opp["effort"] => (/very ?low|low/i.test(e) ? "Low" : /medium/i.test(e) ? "Medium" : e ? "High" : "Low");
const COH = "https://us-east-1.console.aws.amazon.com/costmanagement/home#/cost-optimization-hub";

/** Every saving and governance task the hub knows about, in one list (the Action Center). */
export async function opportunities(opts: { demo?: boolean; force?: boolean } = {}) {
  const demo = !!opts.demo;
  const data = await getCosts(opts);
  const a = analyse(data);
  const [waste, recs, nonprod, tags, budgets] = await Promise.all([
    within(wasteScan(opts), 12000), within(hubRecommendations(opts), 12000), within(nonProdInstances(opts), 12000),
    within(tagScan(opts), 12000), within(awsBudgets(opts), 8000),
  ]);
  const name = (id: string) => accountName(data, id);
  const out: Opp[] = [];
  const seen = new Set<string>();

  for (const w of waste?.items ?? []) {
    const gp = w.action === "modifyVolumeGp3";
    seen.add(w.resourceId);
    out.push({
      id: `waste:${w.account}:${w.resourceId}`, category: gp ? "Modernize" : "Waste",
      title: gp ? `Move ${w.name || w.resourceId} to gp3` : `${w.kind}: ${w.name || w.resourceId}`, detail: w.detail,
      account: w.account, accountName: name(w.account), region: w.region, resourceId: w.resourceId, savings: w.monthly,
      effort: "Low", risk: gp ? "None: online change, same baseline performance" : w.action === "deleteVolume" ? "Low: a backup snapshot is taken first" : w.action ? "Cannot be undone" : "Review before removing",
      action: w.action ? { kind: w.action, label: gp ? "Move to gp3" : w.action === "releaseAddress" ? "Release" : "Delete", confirm: CONFIRM[w.action] } : undefined,
      link: "/waste", source: "Waste scan",
    });
  }
  for (const r of recs?.recs ?? []) {
    if (r.resourceId && seen.has(r.resourceId)) continue;
    const category: Category = /Purchase/.test(r.action) ? "Commitments" : /Graviton|Upgrade/.test(r.action) ? "Modernize" : "Rightsizing";
    out.push({
      id: `coh:${r.id}`, category, title: `${ACTION_LABEL[r.action] ?? r.action}: ${r.recommended || r.resourceType}`,
      detail: `${r.current} → ${r.recommended}${r.restart ? " · needs a restart" : ""}`, account: r.account, accountName: name(r.account),
      region: r.region, resourceId: r.resourceId, savings: r.savings, effort: effortOf(r.effort),
      risk: category === "Commitments" ? "Commitment for the term; ladder purchases" : r.rollback ? "Reversible" : "Test first", link: COH, source: "Cost Optimization Hub",
    });
  }
  for (const n of nonprod?.items ?? []) {
    if (n.scheduled || n.state !== "running") continue;
    out.push({
      id: `sched:${n.account}:${n.instanceId}`, category: "Scheduling", title: `Schedule ${n.name || n.instanceId} for office hours`,
      detail: `${n.type} tagged ${config.environmentTag}=${n.env}, running around the clock. Office hours only (weekdays 07:00-19:00) is about 64% less running time.`,
      account: n.account, accountName: name(n.account), region: n.region, resourceId: n.instanceId, savings: 0, effort: "Low", risk: "Stopped outside office hours",
      action: { kind: "tagResource", label: `Tag ${config.scheduleTag}`, confirm: CONFIRM.tagResource, paramName: "tags",
        fields: [{ name: config.scheduleTag, label: config.scheduleTag, value: config.scheduleValue }] },
      link: "/scheduling", source: "Non-prod scheduling",
    });
    out[out.length - 1].resourceId = `arn:aws:ec2:${n.region}:${n.account}:instance/${n.instanceId}`;
  }
  for (const t of (tags?.resources ?? []).filter((r) => r.missing.length).slice(0, 300)) {
    out.push({
      id: `tag:${t.arn}`, category: "Governance", title: `Add ${t.missing.join(", ")} to ${t.arn.split(/[:/]/).pop()}`,
      detail: `${t.type} is missing ${t.missing.length} mandatory tag(s). Untagged cost cannot be allocated.`,
      account: t.account, accountName: name(t.account), region: t.region, resourceId: t.arn, savings: 0, effort: "Low", risk: "None: existing tags are kept",
      action: { kind: "tagResource", label: "Add tags", confirm: CONFIRM.tagResource, paramName: "tags", fields: t.missing.map((k) => ({ name: k, label: k, placeholder: `Value for ${k}` })) },
      link: "/tags", source: "Tag governance",
    });
  }
  const withBudget = new Set((budgets?.budgets ?? []).filter((b) => b.source === "AWS Budgets").map((b) => b.account));
  for (const acct of a.accounts) {
    if (withBudget.has(acct.id) || acct.forecast < 1) continue;
    const suggested = Math.ceil((Math.max(acct.forecast, acct.last) * 1.1) / 10) * 10;
    out.push({
      id: `budget:${acct.id}`, category: "Budgets", title: `Create a monthly budget for ${acct.name}`,
      detail: `No AWS Budget alerts this account. Suggested limit: 110% of the larger of forecast and last month.`,
      account: acct.id, accountName: acct.name, region: "us-east-1", resourceId: acct.id, savings: 0, effort: "Low", risk: "None: alerts only",
      action: { kind: "createBudget", label: "Create budget", confirm: CONFIRM.createBudget,
        fields: [{ name: "amount", label: "Monthly limit (USD)", value: String(suggested), type: "number" }, { name: "email", label: "Alert email", placeholder: "finops@company.com", type: "email" }] },
      link: "/budgets", source: `AWS Budgets (${BUDGET_NAME})`,
    });
  }
  for (const x of detectAnomalies(data.dailySvc, name).filter((x) => x.open)) {
    out.push({
      id: `anomaly:${x.service}:${x.day}`, category: "Anomalies", title: `Investigate ${x.service} on ${x.day}`,
      detail: `${x.account}: $${x.cost.toFixed(2)} vs usual $${x.expected.toFixed(2)} (+$${x.impact.toFixed(2)}).`,
      account: "", accountName: x.account, region: "", resourceId: x.service, savings: 0, effort: "Medium", risk: "-", link: `/anomalies?service=${encodeURIComponent(x.service)}`, source: "Anomaly detection",
    });
  }
  out.sort((x, y) => y.savings - x.savings);
  const errors = [waste, recs, nonprod, tags].filter((r) => r === null).length;
  return { items: out, actions: demo ? { enabled: false, reason: "Actions are not available on demo data." } : actionsStatus(), partial: errors > 0, fetchedAt: data.fetchedAt, thisMonthSpend: a.totals.mtd };
}
