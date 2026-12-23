import "server-only";
import { EC2Client, DescribeRegionsCommand } from "@aws-sdk/client-ec2";
import { BudgetsClient, DescribeBudgetsCommand } from "@aws-sdk/client-budgets";
import { GlueClient, GetTableCommand } from "@aws-sdk/client-glue";
import { CostOptimizationHubClient, ListEnrollmentStatusesCommand } from "@aws-sdk/client-cost-optimization-hub";
import { ComputeOptimizerClient, GetEnrollmentStatusCommand } from "@aws-sdk/client-compute-optimizer";
import { OrganizationsClient, DescribeOrganizationCommand } from "@aws-sdk/client-organizations";
import { config } from "./config";
import { memo } from "./cache";
import { clientFor, credsFor, roleCheck, hubAccount, errText } from "./aws";

export type HealthState = "ok" | "warn" | "fail";
export type HealthItem = { key: string; label: string; state: HealthState; detail: string; fix?: string };
export type AccountHealth = { accountId: string; reachable: boolean; items: HealthItem[]; outdated: boolean };

const RAW = "https://raw.githubusercontent.com/VaibhavCin2it/finops-hub/main/infra";
export const fixCmd = (acct: string) => `curl -sO ${RAW}/onboard-account.sh && bash onboard-account.sh ${acct}`;

/** "no identity-based policy allows" = the role exists but its permissions are from an old template. */
export const isMissingPermission = (msg: string) =>
  /no identity-based policy allows|UnauthorizedOperation|is not authorized to perform/i.test(msg) && !/explicit deny/i.test(msg);
export const isScpDeny = (msg: string) => /service control policy|explicit deny/i.test(msg);

function classify(e: unknown, label: string, acct: string): Omit<HealthItem, "key" | "label"> {
  const m = errText(e);
  if (isScpDeny(m)) return { state: "fail", detail: m.slice(0, 220), fix: `An organization policy (SCP) blocks ${label}. Ask the organization admin to allow it for FinOpsAthenaRole.` };
  if (isMissingPermission(m) || /AccessDenied/i.test(m)) return { state: "fail", detail: m.slice(0, 220), fix: `Stack in ${acct} is out of date. Run in its CloudShell: ${fixCmd(acct)}` };
  return { state: "fail", detail: m.slice(0, 220) };
}

async function probe(acct: string, key: string, label: string, fn: () => Promise<Omit<HealthItem, "key" | "label">>): Promise<HealthItem> {
  try {
    return { key, label, ...(await fn()) };
  } catch (e) {
    return { key, label, ...classify(e, label, acct) };
  }
}

/** Live permission test of one account (cached 15 minutes). */
export function accountHealth(acct: string, force = false): Promise<AccountHealth> {
  return memo(`health:${acct}`, 15 * 60_000, async () => {
    const role = await roleCheck(acct, force);
    if (!role.ok) {
      return {
        accountId: acct, reachable: false, outdated: false,
        items: [{ key: "role", label: "Hub can use FinOpsAthenaRole", state: "fail", detail: role.error ?? "not reachable", fix: `Run in that account's CloudShell: ${fixCmd(acct)}` }],
      };
    }
    if (force) await credsFor(acct).catch(() => null);
    const hub = await hubAccount().catch(() => "");
    const region = config.athenaRegion;
    const items = await Promise.all([
      probe(acct, "role", "Hub can use FinOpsAthenaRole", async () => ({ state: "ok", detail: "AssumeRole works" })),
      probe(acct, "cur2", "Bill export (summary table)", async () => {
        const g = await clientFor(GlueClient, acct, region);
        try {
          await g.send(new GetTableCommand({ DatabaseName: "finops_cur", Name: "cur2" }));
          return { state: "ok", detail: "finops_cur.cur2 present" };
        } catch (e) {
          if (/EntityNotFound/i.test(errText(e))) return { state: "warn", detail: "No bill export in this account (scan role only). Its costs come from the organization export, if there is one.", fix: `For its own costs run: ${fixCmd(acct)}` };
          throw e;
        }
      }),
      probe(acct, "cur2_detail", "Bill export (resource-level table)", async () => {
        const g = await clientFor(GlueClient, acct, region);
        try {
          await g.send(new GetTableCommand({ DatabaseName: "finops_cur", Name: "cur2_detail" }));
          return { state: "ok", detail: "finops_cur.cur2_detail present (commitments, unit costs)" };
        } catch (e) {
          if (/EntityNotFound/i.test(errText(e))) return { state: "warn", detail: "Resource-level table missing: stack is from an older template, or this account has no bill export.", fix: `Run: ${fixCmd(acct)}` };
          throw e;
        }
      }),
      probe(acct, "ec2", "Inventory scan (EC2, EBS, ELB, tags)", async () => {
        const ec2 = await clientFor(EC2Client, acct, "us-east-1");
        const r = await ec2.send(new DescribeRegionsCommand({}));
        return { state: "ok", detail: `${r.Regions?.length ?? 0} regions visible` };
      }),
      probe(acct, "budgets", "AWS Budgets", async () => {
        const b = await clientFor(BudgetsClient, acct, "us-east-1");
        const r = await b.send(new DescribeBudgetsCommand({ AccountId: acct, MaxResults: 100 }));
        return { state: "ok", detail: `${r.Budgets?.length ?? 0} budgets` };
      }),
      probe(acct, "coh", "Cost Optimization Hub (recommendations)", async () => {
        const c = await clientFor(CostOptimizationHubClient, acct, "us-east-1");
        const r = await c.send(new ListEnrollmentStatusesCommand({}));
        const st = r.items?.[0]?.status ?? "Inactive";
        return st === "Active"
          ? { state: "ok", detail: "Enrolled" }
          : { state: "warn", detail: `Not enrolled (${st}): no rightsizing / Savings Plan recommendations`, fix: `The onboarding script enrols it, or run: aws cost-optimization-hub update-enrollment-status --status Active --region us-east-1` };
      }),
      probe(acct, "co", "Compute Optimizer", async () => {
        const c = await clientFor(ComputeOptimizerClient, acct, "us-east-1");
        const r = await c.send(new GetEnrollmentStatusCommand({}));
        return r.status === "Active"
          ? { state: "ok", detail: "Active" }
          : { state: "warn", detail: `Not active (${r.status ?? "Inactive"})`, fix: "The onboarding script opts in, or run: aws compute-optimizer update-enrollment-status --status Active --region us-east-1" };
      }),
      ...(acct === hub
        ? [probe(acct, "org", "Organization lookup", async () => {
            const o = await clientFor(OrganizationsClient, acct, "us-east-1");
            const r = await o.send(new DescribeOrganizationCommand({}));
            return { state: "ok", detail: `Management account ${r.Organization?.MasterAccountId ?? "?"}` };
          })]
        : []),
    ]);
    const outdated = items.some((i) => i.state === "fail" && i.fix?.includes("out of date"));
    return { accountId: acct, reachable: true, items, outdated };
  }, force);
}
