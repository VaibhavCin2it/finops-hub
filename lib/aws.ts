import "server-only";
import { STSClient, AssumeRoleCommand, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import { config } from "./config";
import { memo } from "./cache";

export const ROLE_NAME = "FinOpsAthenaRole";
export type Creds = { accessKeyId: string; secretAccessKey: string; sessionToken: string };

const sts = new STSClient({ region: process.env.AWS_REGION ?? config.athenaRegion });

export const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/** Temporary credentials for FinOpsAthenaRole in an account (cached ~45 minutes). */
export function credsFor(accountId: string): Promise<Creds> {
  return memo(`creds:${accountId}`, 45 * 60_000, async () => {
    const { Credentials: c } = await sts.send(
      new AssumeRoleCommand({ RoleArn: `arn:aws:iam::${accountId}:role/${ROLE_NAME}`, RoleSessionName: "finops-hub", DurationSeconds: 3600 })
    );
    if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) throw new Error("AssumeRole returned no credentials");
    return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken };
  });
}

/** Build any AWS SDK v3 client for an account + region, using the role. */
export async function clientFor<T>(Ctor: new (cfg: { region: string; credentials: Creds; maxAttempts?: number }) => T, accountId: string, region: string): Promise<T> {
  return new Ctor({ region, credentials: await credsFor(accountId), maxAttempts: 4 });
}

/** The account the app itself runs in (the Amplify environment role's account). */
export function hubAccount(): Promise<string> {
  return memo("hub-account", 24 * 3600_000, async () => {
    const id = (await sts.send(new GetCallerIdentityCommand({}))).Account;
    if (!id) throw new Error("Could not read this app's AWS account");
    return id;
  });
}

export type RoleCheck = { ok: boolean; error?: string };

/** Can the hub assume FinOpsAthenaRole in this account? (cached 30 minutes) */
export function roleCheck(accountId: string, force = false): Promise<RoleCheck> {
  return memo(`role-check:${accountId}`, 30 * 60_000, async () => {
    try {
      await credsFor(accountId);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: /AccessDenied|not authorized/i.test(errText(e)) ? "FinOpsAthenaRole not deployed (or does not trust this hub)" : errText(e) };
    }
  }, force);
}

/** Does this account hold the FinOps bill export (the billing stack's Glue table)? (cached 30 minutes) */
export function hasBillExport(accountId: string, force = false): Promise<RoleCheck> {
  return memo(`bill-export:${accountId}`, 30 * 60_000, async () => {
    const role = await roleCheck(accountId, force);
    if (!role.ok) return role;
    try {
      const { GlueClient, GetTableCommand } = await import("@aws-sdk/client-glue");
      const glue = await clientFor(GlueClient, accountId, config.athenaRegion);
      await glue.send(new GetTableCommand({ DatabaseName: "finops_cur", Name: "cur2" }));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: /AccessDenied|not authorized|EntityNotFound/i.test(errText(e)) ? "No bill export in this account (member role only)" : errText(e) };
    }
  }, force);
}

/** Every account the hub knows about: billingSources, the hub, finops.config.json accounts and (when listed) the organization. */
export async function knownAccounts(): Promise<string[]> {
  const ids = new Set<string>(config.billingSources.map((s) => s.accountId));
  try { ids.add(await hubAccount()); } catch { /* reported elsewhere */ }
  for (const id of Object.keys(config.accounts)) ids.add(id);
  try {
    const { orgInfo } = await import("./org");
    const org = await orgInfo();
    if (org.managementAccountId) ids.add(org.managementAccountId);
    for (const a of org.accounts) if (a.status === "ACTIVE") ids.add(a.id);
  } catch { /* org not available */ }
  return [...ids].filter((id) => /^\d{12}$/.test(id));
}

export type Source = { accountId: string; name: string; scope: "organization" | "account" };

/**
 * Accounts whose bill export the hub reads. Found automatically: any registered account where the billing stack
 * is deployed. When the organization's management account has one with data, it covers every member account,
 * so member-account exports inside the organization are skipped (no double counting).
 */
export function billingSources(force = false): Promise<Source[]> {
  return memo("billing-sources", 30 * 60_000, async () => {
    const ids = await knownAccounts();
    const checks = await Promise.all(ids.map(async (id) => [id, await hasBillExport(id, force)] as const));
    const found = checks.filter(([, c]) => c.ok).map(([id]) => id);
    const { orgInfo } = await import("./org");
    const org = await orgInfo().catch(() => ({ accounts: [] as { id: string }[], managementAccountId: undefined as string | undefined }));
    const mgmt = org.managementAccountId;
    const named = (id: string, scope: Source["scope"]): Source => ({
      accountId: id, scope,
      name: config.billingSources.find((s) => s.accountId === id)?.name ?? config.accounts[id]?.name ?? (scope === "organization" ? "Organization (management account)" : id),
    });
    if (mgmt && found.includes(mgmt) && (await mgmtHasData(mgmt))) {
      const inOrg = new Set(org.accounts.map((a) => a.id));
      let hub: string | undefined;
      try { hub = await hubAccount(); } catch { /* ignore */ }
      const others = found.filter((id) => id !== mgmt && !inOrg.has(id) && id !== hub);
      return [named(mgmt, "organization"), ...others.map((id) => named(id, "account"))];
    }
    if (found.length) return found.map((id) => named(id, id === mgmt ? "organization" : "account"));
    // Nothing detected yet: fall back to config or this account so the pages show the real error.
    if (config.billingSources.length) return config.billingSources.map((s) => named(s.accountId, "account"));
    return [{ accountId: await hubAccount(), name: "This account", scope: "account" }];
  }, force);
}

/** The management account export only counts once it has delivered this month's data. */
export function mgmtHasData(mgmt: string): Promise<boolean> {
  return memo(`mgmt-data:${mgmt}`, 60 * 60_000, async () => {
    try {
      const { query, SUMMARY_TABLE, monthBack } = await import("./athena");
      const rows = await query(mgmt, `SELECT count(*) FROM ${SUMMARY_TABLE} WHERE billing_period = '${monthBack(0)}'`);
      return Number(rows[0]?.[0] ?? 0) > 0;
    } catch {
      return false;
    }
  });
}

/** Accounts to scan for resources: bill sources + scanAccounts + (organization.scanAllAccounts) every registered account whose role works. */
export async function scanAccounts(): Promise<string[]> {
  const ids = new Set((await billingSources()).map((s) => s.accountId));
  const extra = new Set(config.scanAccounts);
  if (config.organization.scanAllAccounts) for (const id of await knownAccounts()) extra.add(id);
  const checks = await Promise.all([...extra].filter((id) => !ids.has(id)).map(async (id) => [id, await roleCheck(id)] as const));
  for (const [id, c] of checks) if (c.ok) ids.add(id);
  for (const a of config.scanAccounts) ids.add(a); // listed explicitly: keep, so errors show
  return [...ids];
}
