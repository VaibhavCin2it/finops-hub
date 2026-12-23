import "server-only";
import { OrganizationsClient, DescribeOrganizationCommand, ListAccountsCommand } from "@aws-sdk/client-organizations";
import { config } from "./config";
import { memo } from "./cache";
import { credsFor, hubAccount, errText } from "./aws";

export type OrgAccount = { id: string; name: string; email: string; status: string; joined?: string };
export type OrgInfo = {
  /** Organization ID (o-...) when known. */
  orgId?: string;
  managementAccountId?: string;
  /** Every account in the organization (needs FinOpsAthenaRole in the management account). */
  accounts: OrgAccount[];
  describeError?: string;
  listError?: string;
};

const orgClient = async (accountId: string) =>
  new OrganizationsClient({ region: "us-east-1", credentials: await credsFor(accountId), maxAttempts: 3 });

/**
 * The AWS Organization the hub account belongs to, and its accounts.
 * DescribeOrganization works from any member account; ListAccounts only from the management account.
 */
export function orgInfo(force = false): Promise<OrgInfo> {
  return memo("org-info", 60 * 60_000, async () => {
    const info: OrgInfo = { accounts: [] };
    let hub: string;
    try {
      hub = await hubAccount();
    } catch (e) {
      info.describeError = errText(e);
      return info;
    }
    info.managementAccountId = config.organization.managementAccountId || undefined;
    try {
      const o = (await (await orgClient(hub)).send(new DescribeOrganizationCommand({}))).Organization;
      info.orgId = o?.Id;
      info.managementAccountId ??= o?.MasterAccountId;
    } catch (e) {
      info.describeError = /AWSOrganizationsNotInUse/.test(errText(e))
        ? "This account is not in an AWS Organization."
        : /AccessDenied|not authorized/i.test(errText(e))
          ? `AWS refused DescribeOrganization (${errText(e).slice(0, 160)}). If the hub stack is already updated, an organization policy (SCP) may block it: set organization.managementAccountId in finops.config.json instead.`
          : errText(e);
    }
    if (info.managementAccountId) {
      try {
        const c = await orgClient(info.managementAccountId);
        let token: string | undefined;
        do {
          const page = await c.send(new ListAccountsCommand({ NextToken: token }));
          for (const a of page.Accounts ?? []) {
            if (!a.Id) continue;
            info.accounts.push({
              id: a.Id, name: a.Name ?? a.Id, email: a.Email ?? "",
              status: String(a.State ?? a.Status ?? "ACTIVE"), joined: a.JoinedTimestamp?.toISOString().slice(0, 10),
            });
          }
          token = page.NextToken;
        } while (token);
      } catch (e) {
        info.listError = /AccessDenied|not authorized|AssumeRole/i.test(errText(e))
          ? `Deploy the FinOps billing stack in the management account ${info.managementAccountId} to list every account automatically.`
          : errText(e);
      }
    }
    return info;
  }, force);
}

/** Hide most of an email address on a dashboard anyone with the link can open. */
export function maskEmail(email: string) {
  const [user, domain] = email.split("@");
  if (!domain) return email ? "•••" : "";
  return `${user.slice(0, 2)}${"•".repeat(Math.max(3, Math.min(8, user.length - 2)))}@${domain}`;
}

/** Whether to show full owner emails, from config.organization.showEmails. */
export function showFullEmails() {
  const mode = config.organization.showEmails;
  if (mode === "always") return true;
  if (mode === "never") return false;
  return !!process.env.FINOPS_DASHBOARD_PASSWORD;
}
