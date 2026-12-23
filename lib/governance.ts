import "server-only";
import { ResourceGroupsTaggingAPIClient, GetResourcesCommand } from "@aws-sdk/client-resource-groups-tagging-api";
import { EC2Client, paginateDescribeInstances, paginateDescribeVolumes } from "@aws-sdk/client-ec2";
import { BudgetsClient, DescribeBudgetsCommand } from "@aws-sdk/client-budgets";
import { config } from "./config";
import { clientFor, scanAccounts, billingSources, errText } from "./aws";
import { memo } from "./cache";
import { regionsToScan, type ScanError } from "./optimize";
import * as demo from "./demo-optimize";

const TTL = () => config.cacheMinutes * 60_000;

export type TaggedResource = { arn: string; type: string; account: string; region: string; tags: Record<string, string>; missing: string[] };
export type TagScan = { resources: TaggedResource[]; errors: ScanError[]; regions: string[]; truncated: boolean };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function missingTags(tags: Record<string, string>) {
  const have = new Set(Object.entries(tags).filter(([, v]) => v !== "").map(([k]) => norm(k)));
  return config.mandatoryTags.filter((t) => !have.has(norm(t)));
}

function typeOf(arn: string) {
  const p = arn.split(":");
  const svc = p[2] ?? "";
  const res = (p.slice(5).join(":").split(/[/:]/)[0] || "").toLowerCase();
  return res && res !== arn ? `${svc}:${res}` : svc;
}

/** Every taggable resource the Tagging API knows, plus all EC2 instances and EBS volumes (the API skips never-tagged ones). */
export function tagScan(opts: { demo?: boolean; force?: boolean } = {}): Promise<TagScan> {
  if (opts.demo) return Promise.resolve(demo.tags());
  return memo("tags", TTL(), async () => {
    const errors: ScanError[] = [];
    let accounts: string[] = [], regions: string[] = [];
    try {
      [accounts, regions] = await Promise.all([scanAccounts(), regionsToScan()]);
    } catch (e) {
      errors.push({ account: "-", region: "-", what: "This app's AWS role", error: errText(e) });
    }
    const byArn = new Map<string, TaggedResource>();
    let truncated = false;
    await Promise.all(accounts.flatMap((account) => regions.map(async (region) => {
      const add = (arn: string, tags: Record<string, string>) => {
        if (!byArn.has(arn)) byArn.set(arn, { arn, type: typeOf(arn), account, region, tags, missing: missingTags(tags) });
      };
      try {
        const api = await clientFor(ResourceGroupsTaggingAPIClient, account, region);
        let token: string | undefined;
        let n = 0;
        do {
          const r = await api.send(new GetResourcesCommand({ PaginationToken: token, ResourcesPerPage: 100 }));
          for (const x of r.ResourceTagMappingList ?? []) {
            if (x.ResourceARN) add(x.ResourceARN, Object.fromEntries((x.Tags ?? []).map((t) => [t.Key ?? "", t.Value ?? ""])));
          }
          token = r.PaginationToken || undefined;
          if (++n >= 30) { truncated = true; break; }
        } while (token);
      } catch (e) {
        errors.push({ account, region, what: "Tagging API", error: errText(e) });
      }
      try {
        const ec2 = await clientFor(EC2Client, account, region);
        const t = (tags?: { Key?: string; Value?: string }[]) => Object.fromEntries((tags ?? []).map((x) => [x.Key ?? "", x.Value ?? ""]));
        for await (const p of paginateDescribeInstances({ client: ec2 }, { Filters: [{ Name: "instance-state-name", Values: ["pending", "running", "stopping", "stopped"] }] })) {
          for (const r of p.Reservations ?? []) for (const i of r.Instances ?? []) add(`arn:aws:ec2:${region}:${account}:instance/${i.InstanceId}`, t(i.Tags));
        }
        for await (const p of paginateDescribeVolumes({ client: ec2 }, {})) {
          for (const v of p.Volumes ?? []) add(`arn:aws:ec2:${region}:${account}:volume/${v.VolumeId}`, t(v.Tags));
        }
      } catch (e) {
        errors.push({ account, region, what: "EC2 inventory", error: errText(e) });
      }
    })));
    return { resources: [...byArn.values()], errors, regions, truncated };
  }, opts.force);
}

// ---------------- AWS Budgets ----------------
export type Budget = {
  account: string; name: string; type: string; period: string; limit: number; actual: number; forecast: number | null; source: "AWS Budgets" | "finops.config.json";
};

export function awsBudgets(opts: { demo?: boolean; force?: boolean } = {}): Promise<{ budgets: Budget[]; errors: ScanError[] }> {
  if (opts.demo) return Promise.resolve(demo.budgets());
  return memo("budgets", TTL(), async () => {
    const errors: ScanError[] = [];
    const budgets: Budget[] = [];
    let accounts = new Set<string>();
    try {
      accounts = new Set([...(await billingSources()).map((s) => s.accountId), ...(await scanAccounts())]);
    } catch (e) {
      errors.push({ account: "-", region: "global", what: "This app's AWS role", error: errText(e) });
    }
    for (const account of accounts) {
      try {
        const b = await clientFor(BudgetsClient, account, "us-east-1");
        let token: string | undefined;
        do {
          const r = await b.send(new DescribeBudgetsCommand({ AccountId: account, NextToken: token, MaxResults: 100 }));
          for (const x of r.Budgets ?? []) {
            if (x.BudgetType !== "COST") continue;
            budgets.push({
              account, name: x.BudgetName ?? "", type: x.BudgetType ?? "", period: x.TimeUnit ?? "",
              limit: Number(x.BudgetLimit?.Amount ?? 0), actual: Number(x.CalculatedSpend?.ActualSpend?.Amount ?? 0),
              forecast: x.CalculatedSpend?.ForecastedSpend?.Amount ? Number(x.CalculatedSpend.ForecastedSpend.Amount) : null,
              source: "AWS Budgets",
            });
          }
          token = r.NextToken;
        } while (token);
      } catch (e) {
        errors.push({ account, region: "global", what: "AWS Budgets", error: errText(e) });
      }
    }
    return { budgets, errors };
  }, opts.force);
}
