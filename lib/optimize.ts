import "server-only";
import {
  EC2Client, DescribeRegionsCommand, paginateDescribeVolumes, DescribeAddressesCommand, paginateDescribeSnapshots,
  DescribeImagesCommand, paginateDescribeInstances, type Tag as Ec2Tag,
} from "@aws-sdk/client-ec2";
import {
  ElasticLoadBalancingV2Client, paginateDescribeLoadBalancers, paginateDescribeTargetGroups, DescribeTargetHealthCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";
import { CostOptimizationHubClient, ListRecommendationsCommand } from "@aws-sdk/client-cost-optimization-hub";
import { ComputeOptimizerClient, GetEC2InstanceRecommendationsCommand } from "@aws-sdk/client-compute-optimizer";
import { config } from "./config";
import { clientFor, scanAccounts, hubAccount, errText } from "./aws";
import { memo } from "./cache";
import { billedRegions } from "./detail";
import * as demo from "./demo-optimize";

const TTL = () => config.cacheMinutes * 60_000;
/** Used only when no account may call ec2:DescribeRegions. */
const FALLBACK_REGIONS = ["af-south-1", "ap-south-1", "ap-southeast-1", "eu-central-1", "eu-west-1", "eu-west-2", "us-east-1", "us-east-2", "us-west-2"];

export type ScanError = { account: string; region: string; what: string; error: string };

/** Regions to scan: config.scanRegions, else regions in the bill, else every enabled region. */
export function regionsToScan(): Promise<string[]> {
  return memo("regions", TTL(), async () => {
    const billed = await billedRegions();
    if (billed.length) return billed;
    // Ask any account whose role allows it (the hub first); fall back to the common regions.
    const candidates = [...new Set([await hubAccount().catch(() => ""), ...(await scanAccounts().catch(() => [] as string[]))])].filter(Boolean);
    for (const acct of candidates) {
      try {
        const ec2 = await clientFor(EC2Client, acct, "us-east-1");
        const r = await ec2.send(new DescribeRegionsCommand({}));
        const list = (r.Regions ?? []).map((x) => x.RegionName!).filter(Boolean).sort();
        if (list.length) return list;
      } catch { /* try the next account */ }
    }
    return FALLBACK_REGIONS;
  });
}

async function forEachAccountRegion<T>(what: string, fn: (account: string, region: string) => Promise<T[]>, errors: ScanError[]): Promise<T[]> {
  let accounts: string[], regions: string[];
  try {
    [accounts, regions] = await Promise.all([scanAccounts(), regionsToScan()]);
  } catch (e) {
    errors.push({ account: "-", region: "-", what: "This app's AWS role", error: errText(e) });
    return [];
  }
  const jobs = accounts.flatMap((a) => regions.map((r) => ({ a, r })));
  const out = await Promise.all(jobs.map(async ({ a, r }) => {
    try {
      return await fn(a, r);
    } catch (e) {
      errors.push({ account: a, region: r, what, error: errText(e) });
      return [];
    }
  }));
  return out.flat();
}

const tagsOf = (tags?: { Key?: string; Value?: string }[]) => Object.fromEntries((tags ?? []).map((t) => [t.Key ?? "", t.Value ?? ""]));
const nameOf = (tags?: Ec2Tag[]) => tags?.find((t) => t.Key === "Name")?.Value ?? "";
const daysSince = (d?: Date | string) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 864e5) : null);

// ---------------- Waste scan ----------------
// Estimates at us-east-1 list prices (per month). Other regions differ by a few percent.
const EBS_GB: Record<string, number> = { gp3: 0.08, gp2: 0.1, io1: 0.125, io2: 0.125, st1: 0.045, sc1: 0.015, standard: 0.05 };
const EIP_MONTH = 0.005 * 730;
const SNAP_GB = 0.05;
const LB_MONTH: Record<string, number> = { application: 0.0225 * 730, network: 0.0225 * 730, gateway: 0.0125 * 730 };

export type WasteKind = "Unattached EBS volume" | "Unused Elastic IP" | "Old snapshot" | "Long-stopped instance" | "Idle load balancer" | "gp2 volume (move to gp3)";
export type ActionKind = "deleteVolume" | "releaseAddress" | "deleteSnapshot" | "stopInstance" | "startInstance" | "modifyVolumeGp3" | "tagResource" | "createBudget";
/** Kinds that are idle resources (counted as waste in KPIs); the rest are cheaper-configuration savings. */
export const IDLE_KINDS: WasteKind[] = ["Unattached EBS volume", "Unused Elastic IP", "Old snapshot", "Long-stopped instance", "Idle load balancer"];

/** gp3 settings that keep a gp2 volume's baseline performance, and the monthly saving after paying for them. */
export function gp3Plan(sizeGiB: number) {
  const gp2Iops = Math.min(16000, Math.max(100, sizeGiB * 3));
  const iops = Math.max(3000, gp2Iops);
  const throughput = sizeGiB > 170 ? 250 : 125;
  const saving = sizeGiB * (EBS_GB.gp2 - EBS_GB.gp3) - (iops - 3000) * 0.005 - (throughput - 125) * 0.04;
  return { iops, throughput, saving };
}
export type WasteItem = {
  kind: WasteKind; account: string; region: string; resourceId: string; name: string; detail: string;
  monthly: number; ageDays: number | null; action: ActionKind | null; tags: Record<string, string>;
};

async function scanRegion(account: string, region: string): Promise<WasteItem[]> {
  const ec2 = await clientFor(EC2Client, account, region);
  const items: WasteItem[] = [];

  const [volumes, addresses, images] = await Promise.all([
    (async () => { const v = []; for await (const p of paginateDescribeVolumes({ client: ec2 }, {})) v.push(...(p.Volumes ?? [])); return v; })(),
    ec2.send(new DescribeAddressesCommand({})).then((r) => r.Addresses ?? []),
    ec2.send(new DescribeImagesCommand({ Owners: ["self"] })).then((r) => r.Images ?? []),
  ]);

  for (const v of volumes) {
    if (v.VolumeType === "gp2" && v.State === "in-use") {
      const plan = gp3Plan(v.Size ?? 0);
      if (plan.saving >= 0.5) items.push({
        kind: "gp2 volume (move to gp3)", account, region, resourceId: v.VolumeId!, name: nameOf(v.Tags),
        detail: `${v.Size} GiB gp2 → gp3 at ${plan.iops} IOPS / ${plan.throughput} MiB/s (same baseline, no downtime)`,
        monthly: plan.saving, ageDays: daysSince(v.CreateTime), action: "modifyVolumeGp3", tags: tagsOf(v.Tags),
      });
    }
    if (v.State !== "available") continue;
    items.push({
      kind: "Unattached EBS volume", account, region, resourceId: v.VolumeId!, name: nameOf(v.Tags),
      detail: `${v.Size} GiB ${v.VolumeType}`, monthly: (v.Size ?? 0) * (EBS_GB[v.VolumeType ?? "gp3"] ?? 0.08),
      ageDays: daysSince(v.CreateTime), action: "deleteVolume", tags: tagsOf(v.Tags),
    });
  }
  for (const a of addresses) {
    if (a.AssociationId) continue;
    items.push({
      kind: "Unused Elastic IP", account, region, resourceId: a.AllocationId ?? a.PublicIp ?? "", name: nameOf(a.Tags),
      detail: a.PublicIp ?? "", monthly: EIP_MONTH, ageDays: null, action: a.AllocationId ? "releaseAddress" : null, tags: tagsOf(a.Tags),
    });
  }

  const amiSnaps = new Set(images.flatMap((i) => (i.BlockDeviceMappings ?? []).map((b) => b.Ebs?.SnapshotId).filter(Boolean) as string[]));
  let snapCount = 0;
  for await (const p of paginateDescribeSnapshots({ client: ec2 }, { OwnerIds: ["self"] })) {
    for (const s of p.Snapshots ?? []) {
      const age = daysSince(s.StartTime);
      if (age == null || age <= 90 || amiSnaps.has(s.SnapshotId!) || s.State !== "completed") continue;
      if (snapCount++ > 1000) break;
      items.push({
        kind: "Old snapshot", account, region, resourceId: s.SnapshotId!, name: nameOf(s.Tags),
        detail: `${s.VolumeSize} GiB from ${s.VolumeId ?? "deleted volume"}`, monthly: (s.VolumeSize ?? 0) * SNAP_GB,
        ageDays: age, action: "deleteSnapshot", tags: tagsOf(s.Tags),
      });
    }
  }

  const volSize = new Map(volumes.map((v) => [v.VolumeId!, (v.Size ?? 0) * (EBS_GB[v.VolumeType ?? "gp3"] ?? 0.08)]));
  for await (const p of paginateDescribeInstances({ client: ec2 }, { Filters: [{ Name: "instance-state-name", Values: ["stopped"] }] })) {
    for (const r of p.Reservations ?? []) for (const i of r.Instances ?? []) {
      const m = /\((\d{4}-\d{2}-\d{2}[^)]*)\)/.exec(i.StateTransitionReason ?? "");
      const age = m ? daysSince(m[1].replace(" GMT", "Z").replace(" ", "T")) : null;
      if (age == null || age <= 14) continue;
      const ebs = (i.BlockDeviceMappings ?? []).reduce((t, b) => t + (volSize.get(b.Ebs?.VolumeId ?? "") ?? 0), 0);
      items.push({
        kind: "Long-stopped instance", account, region, resourceId: i.InstanceId!, name: nameOf(i.Tags),
        detail: `${i.InstanceType}, stopped ${age} days; EBS still billed`, monthly: ebs, ageDays: age, action: null, tags: tagsOf(i.Tags),
      });
    }
  }

  try {
    const elb = await clientFor(ElasticLoadBalancingV2Client, account, region);
    const lbs = [];
    for await (const p of paginateDescribeLoadBalancers({ client: elb }, {})) lbs.push(...(p.LoadBalancers ?? []));
    if (lbs.length) {
      const tgs = [];
      for await (const p of paginateDescribeTargetGroups({ client: elb }, {})) tgs.push(...(p.TargetGroups ?? []));
      const targets = new Map<string, number>();
      await Promise.all(tgs.map(async (tg) => {
        const h = await elb.send(new DescribeTargetHealthCommand({ TargetGroupArn: tg.TargetGroupArn }));
        const n = (h.TargetHealthDescriptions ?? []).length;
        for (const lb of tg.LoadBalancerArns ?? []) targets.set(lb, (targets.get(lb) ?? 0) + n);
      }));
      for (const lb of lbs) {
        if ((targets.get(lb.LoadBalancerArn!) ?? 0) > 0) continue;
        items.push({
          kind: "Idle load balancer", account, region, resourceId: lb.LoadBalancerName ?? lb.LoadBalancerArn!, name: lb.LoadBalancerName ?? "",
          detail: `${lb.Type} load balancer with no registered targets`, monthly: LB_MONTH[lb.Type ?? "application"] ?? 16.4,
          ageDays: daysSince(lb.CreatedTime), action: null, tags: {},
        });
      }
    }
  } catch (e) {
    if (!/AccessDenied|not authorized/i.test(errText(e))) throw e;
  }
  return items;
}

export type WasteScan = { items: WasteItem[]; errors: ScanError[]; regions: string[]; scannedAt: string; demo: boolean };

export function wasteScan(opts: { demo?: boolean; force?: boolean } = {}): Promise<WasteScan> {
  if (opts.demo) return Promise.resolve(demo.waste());
  return memo("waste", TTL(), async () => {
    const errors: ScanError[] = [];
    const items = await forEachAccountRegion("waste scan", scanRegion, errors);
    items.sort((a, b) => b.monthly - a.monthly);
    return { items, errors, regions: await regionsToScan().catch(() => []), scannedAt: new Date().toISOString(), demo: false };
  }, opts.force);
}

// ---------------- Cost Optimization Hub ----------------
export type Rec = {
  id: string; account: string; region: string; resourceId: string; resourceType: string; action: string;
  current: string; recommended: string; savings: number; savingsPct: number; cost: number; effort: string;
  restart: boolean; rollback: boolean; lookback: number | null;
};
export type RecResult = { recs: Rec[]; errors: ScanError[]; enrolled: boolean; demo: boolean };

export function hubRecommendations(opts: { demo?: boolean; force?: boolean } = {}): Promise<RecResult> {
  if (opts.demo) return Promise.resolve(demo.recommendations());
  return memo("coh", TTL(), async () => {
    const errors: ScanError[] = [];
    const seen = new Map<string, Rec>();
    let enrolled = true;
    let accounts: string[] = [];
    try { accounts = await scanAccounts(); } catch (e) { errors.push({ account: "-", region: "-", what: "This app's AWS role", error: errText(e) }); }
    for (const account of accounts) {
      try {
        const coh = await clientFor(CostOptimizationHubClient, account, "us-east-1");
        let token: string | undefined;
        let pages = 0;
        do {
          const r = await coh.send(new ListRecommendationsCommand({ maxResults: 100, nextToken: token, includeAllRecommendations: false }));
          for (const x of r.items ?? []) {
            if (!x.recommendationId) continue;
            seen.set(x.recommendationId, {
              id: x.recommendationId, account: x.accountId ?? account, region: x.region ?? "", resourceId: x.resourceId ?? "",
              resourceType: x.currentResourceType ?? "", action: x.actionType ?? "", current: x.currentResourceSummary ?? "",
              recommended: x.recommendedResourceSummary ?? "", savings: x.estimatedMonthlySavings ?? 0,
              savingsPct: x.estimatedSavingsPercentage ?? 0, cost: x.estimatedMonthlyCost ?? 0, effort: x.implementationEffort ?? "",
              restart: !!x.restartNeeded, rollback: !!x.rollbackPossible, lookback: x.recommendationLookbackPeriodInDays ?? null,
            });
          }
          token = r.nextToken;
        } while (token && ++pages < 20);
      } catch (e) {
        const msg = errText(e);
        if (/enroll|opt.?in|not.*(enabled|activated)/i.test(msg)) enrolled = false;
        errors.push({ account, region: "us-east-1", what: "Cost Optimization Hub", error: msg });
      }
    }
    const recs = [...seen.values()].sort((a, b) => b.savings - a.savings);
    return { recs, errors, enrolled: enrolled || recs.length > 0, demo: false };
  }, opts.force);
}

// ---------------- Compute Optimizer (EC2 rightsizing detail) ----------------
export type Rightsize = {
  account: string; region: string; instanceId: string; name: string; finding: string; current: string;
  recommended: string; savings: number; cpuMax: number | null; reasons: string[];
};

export function ec2Rightsizing(opts: { demo?: boolean; force?: boolean } = {}): Promise<{ items: Rightsize[]; errors: ScanError[]; notOptedIn?: string[] }> {
  if (opts.demo) return Promise.resolve(demo.rightsizing());
  return memo("co-ec2", TTL(), async () => {
    const errors: ScanError[] = [];
    const items = await forEachAccountRegion("Compute Optimizer", async (account, region) => {
      const co = await clientFor(ComputeOptimizerClient, account, region);
      const out: Rightsize[] = [];
      let token: string | undefined;
      do {
        const r = await co.send(new GetEC2InstanceRecommendationsCommand({ nextToken: token, maxResults: 100 }));
        for (const x of r.instanceRecommendations ?? []) {
          const opt = x.recommendationOptions?.[0];
          out.push({
            account, region, instanceId: (x.instanceArn ?? "").split("/").pop() ?? "", name: x.instanceName ?? "",
            finding: x.finding ?? "", current: x.currentInstanceType ?? "", recommended: opt?.instanceType ?? "",
            savings: opt?.savingsOpportunity?.estimatedMonthlySavings?.value ?? 0,
            cpuMax: x.utilizationMetrics?.find((m) => m.name === "Cpu")?.value ?? null,
            reasons: (x.findingReasonCodes ?? []).map(String),
          });
        }
        token = r.nextToken;
      } while (token);
      return out;
    }, errors);
    // "Not opted in" is a setup state, not a failure: report those accounts once, separately.
    const optIn = (e: ScanError) => /OptInRequired|not registered for recommendation/i.test(e.error);
    const notOptedIn = [...new Set(errors.filter(optIn).map((e) => e.account))];
    const rest = errors.filter((e) => !optIn(e));
    const uniq = rest.filter((e, i) => rest.findIndex((x) => x.account === e.account && x.error === e.error) === i);
    return { items: items.sort((a, b) => b.savings - a.savings), errors: uniq, notOptedIn };
  }, opts.force);
}

// ---------------- Non-production instances (scheduling) ----------------
export type NonProd = {
  account: string; region: string; instanceId: string; name: string; type: string; state: string;
  env: string; scheduled: boolean; launched: string;
};

export function nonProdInstances(opts: { demo?: boolean; force?: boolean } = {}): Promise<{ items: NonProd[]; errors: ScanError[] }> {
  if (opts.demo) return Promise.resolve(demo.nonProd());
  return memo("nonprod", TTL(), async () => {
    const errors: ScanError[] = [];
    const values = [...new Set(config.nonProdValues.flatMap((v) => [v, v.toUpperCase(), v[0].toUpperCase() + v.slice(1)]))];
    const items = await forEachAccountRegion("non-prod instances", async (account, region) => {
      const ec2 = await clientFor(EC2Client, account, region);
      const out: NonProd[] = [];
      for await (const p of paginateDescribeInstances({ client: ec2 }, {
        Filters: [
          { Name: `tag:${config.environmentTag}`, Values: values },
          { Name: "instance-state-name", Values: ["running", "stopped"] },
        ],
      })) {
        for (const r of p.Reservations ?? []) for (const i of r.Instances ?? []) {
          const tags = tagsOf(i.Tags);
          out.push({
            account, region, instanceId: i.InstanceId!, name: tags.Name ?? "", type: i.InstanceType ?? "", state: i.State?.Name ?? "",
            env: tags[config.environmentTag] ?? "", scheduled: (tags[config.scheduleTag] ?? "").toLowerCase() === config.scheduleValue.toLowerCase(),
            launched: i.LaunchTime ? new Date(i.LaunchTime).toISOString().slice(0, 10) : "",
          });
        }
      }
      return out;
    }, errors);
    return { items, errors };
  }, opts.force);
}
