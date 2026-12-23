import { rng } from "./demo";
import { config } from "./config";
import type { WasteScan, WasteItem, RecResult, Rec, Rightsize, NonProd } from "./optimize";
import type { TagScan, TaggedResource, Budget } from "./governance";

const P = "100000000001", S = "100000000002", D = "100000000003", X = "100000000004";
const hex = (r: () => number, n: number) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join("");

export function waste(): WasteScan {
  const r = rng(11);
  const items: WasteItem[] = [
    { kind: "Unattached EBS volume", account: S, region: "eu-west-1", resourceId: `vol-0${hex(r, 16)}`, name: "old-build-cache", detail: "500 GiB gp2", monthly: 50, ageDays: 211, action: "deleteVolume", tags: { Environment: "staging" } },
    { kind: "Unattached EBS volume", account: P, region: "eu-west-1", resourceId: `vol-0${hex(r, 16)}`, name: "", detail: "200 GiB gp3", monthly: 16, ageDays: 64, action: "deleteVolume", tags: {} },
    { kind: "Unattached EBS volume", account: D, region: "eu-west-1", resourceId: `vol-0${hex(r, 16)}`, name: "spark-scratch", detail: "1000 GiB st1", monthly: 45, ageDays: 33, action: "deleteVolume", tags: { Environment: "dev" } },
    { kind: "Unused Elastic IP", account: P, region: "us-east-1", resourceId: `eipalloc-0${hex(r, 16)}`, name: "", detail: "52.4.118.20", monthly: 3.65, ageDays: null, action: "releaseAddress", tags: {} },
    { kind: "Unused Elastic IP", account: X, region: "af-south-1", resourceId: `eipalloc-0${hex(r, 16)}`, name: "test-nat", detail: "13.244.91.7", monthly: 3.65, ageDays: null, action: "releaseAddress", tags: {} },
    { kind: "Old snapshot", account: P, region: "eu-west-1", resourceId: `snap-0${hex(r, 16)}`, name: "pre-upgrade-db", detail: "800 GiB from vol-0a1b2c3d", monthly: 40, ageDays: 402, action: "deleteSnapshot", tags: {} },
    { kind: "Old snapshot", account: S, region: "eu-west-1", resourceId: `snap-0${hex(r, 16)}`, name: "", detail: "100 GiB from deleted volume", monthly: 5, ageDays: 155, action: "deleteSnapshot", tags: {} },
    { kind: "Long-stopped instance", account: X, region: "af-south-1", resourceId: `i-0${hex(r, 16)}`, name: "poc-graphdb", detail: "r6i.xlarge, stopped 47 days; EBS still billed", monthly: 24, ageDays: 47, action: null, tags: { Environment: "sandbox" } },
    { kind: "gp2 volume (move to gp3)", account: P, region: "eu-west-1", resourceId: `vol-0${hex(r, 16)}`, name: "orders-db-data", detail: "1000 GiB gp2 → gp3 at 3000 IOPS / 250 MiB/s (same baseline, no downtime)", monthly: 15, ageDays: 400, action: "modifyVolumeGp3", tags: { Environment: "prod" } },
    { kind: "gp2 volume (move to gp3)", account: D, region: "eu-west-1", resourceId: `vol-0${hex(r, 16)}`, name: "airflow-root", detail: "300 GiB gp2 → gp3 at 3000 IOPS / 250 MiB/s (same baseline, no downtime)", monthly: 1.2, ageDays: 210, action: "modifyVolumeGp3", tags: {} },
    { kind: "Idle load balancer", account: S, region: "eu-west-1", resourceId: "staging-legacy-alb", name: "staging-legacy-alb", detail: "application load balancer with no registered targets", monthly: 16.43, ageDays: 300, action: null, tags: {} },
  ];
  for (const i of items) if (i.ageDays === null && i.kind !== "Unused Elastic IP") i.ageDays = 30;
  return { items: items.sort((a, b) => b.monthly - a.monthly), errors: [], regions: ["af-south-1", "eu-west-1", "us-east-1"], scannedAt: new Date().toISOString(), demo: true };
}

export function recommendations(): RecResult {
  const r = rng(5);
  const mk = (account: string, region: string, resourceType: string, action: string, current: string, recommended: string, cost: number, savings: number, effort: string, restart: boolean): Rec => ({
    id: hex(r, 12), account, region, resourceId: /SavingsPlans|ReservedInstances/.test(resourceType) ? "-" : `${resourceType === "Ec2Instance" ? "i" : resourceType === "EbsVolume" ? "vol" : "res"}-0${hex(r, 12)}`,
    resourceType, action, current, recommended, savings, savingsPct: cost ? (savings / cost) * 100 : 0, cost, effort, restart, rollback: true, lookback: 14,
  });
  const recs: Rec[] = [
    mk(P, "us-east-1", "ComputeSavingsPlans", "PurchaseSavingsPlans", "On-Demand compute", "Compute Savings Plan, 1 year, no upfront, $1.10/hour", 2400, 540, "VeryLow", false),
    mk(P, "eu-west-1", "RdsReservedInstances", "PurchaseReservedInstances", "db.r6g.xlarge On-Demand", "2 x db.r6g.xlarge RI, 1 year, partial upfront", 820, 260, "VeryLow", false),
    mk(P, "eu-west-1", "Ec2Instance", "Rightsize", "m5.2xlarge", "m6i.xlarge", 280, 142, "Medium", true),
    mk(D, "eu-west-1", "Ec2Instance", "MigrateToGraviton", "r6i.2xlarge", "r7g.2xlarge", 430, 86, "High", true),
    mk(S, "eu-west-1", "Ec2Instance", "Stop", "t3.xlarge (CPU max 2%)", "Stop when idle", 121, 121, "Low", true),
    mk(S, "eu-west-1", "EbsVolume", "Upgrade", "gp2 500 GiB", "gp3 500 GiB", 50, 10, "VeryLow", false),
    mk(P, "eu-west-1", "LambdaFunction", "Rightsize", "3008 MB memory", "1536 MB memory", 64, 29, "VeryLow", false),
    mk(D, "eu-west-1", "EcsService", "Rightsize", "4 vCPU / 16 GB tasks", "2 vCPU / 8 GB tasks", 190, 88, "Low", true),
    mk(X, "af-south-1", "Ec2Instance", "Delete", "r6i.xlarge (stopped 47 days)", "Delete instance and volumes", 24, 24, "Low", false),
  ];
  return { recs: recs.sort((a, b) => b.savings - a.savings), errors: [], enrolled: true, demo: true };
}

export function rightsizing(): { items: Rightsize[]; errors: [] } {
  return {
    errors: [],
    items: [
      { account: P, region: "eu-west-1", instanceId: "i-0a41f2c9d81e7b3a1", name: "api-worker-3", finding: "Overprovisioned", current: "m5.2xlarge", recommended: "m6i.xlarge", savings: 142, cpuMax: 21, reasons: ["CPUOverprovisioned", "MemoryOverprovisioned"] },
      { account: S, region: "eu-west-1", instanceId: "i-07c3e9b1a5d2f8e40", name: "staging-build", finding: "Overprovisioned", current: "t3.xlarge", recommended: "t3.large", savings: 60, cpuMax: 9, reasons: ["CPUOverprovisioned"] },
      { account: D, region: "eu-west-1", instanceId: "i-0b9d4e2f6a1c3e5d7", name: "etl-runner", finding: "Underprovisioned", current: "c6i.large", recommended: "c6i.xlarge", savings: -62, cpuMax: 99, reasons: ["CPUUnderprovisioned"] },
      { account: P, region: "eu-west-1", instanceId: "i-0e2a7c4b9d1f3a6c8", name: "web-1", finding: "Optimized", current: "c6g.large", recommended: "c6g.large", savings: 0, cpuMax: 58, reasons: [] },
    ],
  };
}

export function nonProd(): { items: NonProd[]; errors: [] } {
  const list: [string, string, string, string, string, boolean][] = [
    [S, "i-07c3e9b1a5d2f8e40", "staging-build", "t3.xlarge", "running", true],
    [S, "i-0f1e2d3c4b5a69788", "staging-api", "m6i.large", "running", true],
    [S, "i-0a9b8c7d6e5f40312", "staging-db-proxy", "t3.medium", "running", false],
    [D, "i-0c1d2e3f4a5b6c7d8", "dev-notebook", "r6i.large", "stopped", true],
    [X, "i-0d4c3b2a1f0e9d8c7", "sandbox-k8s-node", "t3.large", "running", false],
  ];
  return {
    errors: [],
    items: list.map(([account, instanceId, name, type, state, scheduled]) => ({
      account, region: account === X ? "af-south-1" : "eu-west-1", instanceId, name, type, state,
      env: account === S ? "staging" : account === D ? "dev" : "sandbox", scheduled, launched: "2026-09-14",
    })),
  };
}

export function tags(): TagScan {
  const r = rng(3);
  const types = ["ec2:instance", "ec2:volume", "rds:db", "s3", "lambda:function", "elasticloadbalancing:loadbalancer", "dynamodb:table", "eks:cluster"];
  const accounts = [P, S, D, X];
  const resources: TaggedResource[] = [];
  for (let i = 0; i < 240; i++) {
    const account = accounts[Math.floor(r() * 4)];
    const type = types[Math.floor(r() * types.length)];
    const tags: Record<string, string> = {};
    const complete = account === P ? 0.97 : account === D ? 0.9 : account === S ? 0.82 : 0.5;
    for (const t of config.mandatoryTags) if (r() < complete + (t === "Environment" ? 0.12 : 0)) tags[t] = t === "Environment" ? (account === P ? "prod" : "dev") : "x";
    const missing = config.mandatoryTags.filter((t) => !(t in tags));
    const [svc, res] = type.split(":");
    resources.push({ arn: `arn:aws:${svc}:eu-west-1:${account}:${res ?? ""}${res ? "/" : ""}${svc}-${hex(r, 8)}`, type, account, region: "eu-west-1", tags, missing });
  }
  return { resources, errors: [], regions: ["eu-west-1", "us-east-1"], truncated: false };
}

export function budgets(): { budgets: Budget[]; errors: [] } {
  const now = new Date();
  const day = now.getUTCDate(), dim = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const b = (name: string, limit: number, pace: number): Budget => ({
    account: P, name, type: "COST", period: "MONTHLY", limit, actual: (limit * pace * day) / dim, forecast: limit * pace, source: "AWS Budgets",
  });
  return { errors: [], budgets: [b("Organisation monthly", 12000, 0.96), b("Data platform", 2900, 1.12), b("AI / Bedrock", 600, 1.35), b("Sandbox", 450, 0.6)] };
}
