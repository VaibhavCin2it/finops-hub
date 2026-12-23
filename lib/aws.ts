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

/** Payer accounts that hold the bill export (config, or this account). */
export async function billingSources(): Promise<{ accountId: string; name: string }[]> {
  if (config.billingSources.length) return config.billingSources.map((s) => ({ accountId: s.accountId, name: s.name ?? s.accountId }));
  return [{ accountId: await hubAccount(), name: "This account" }];
}

/** Accounts to scan for resources: billing sources + scanAccounts. */
export async function scanAccounts(): Promise<string[]> {
  const ids = new Set((await billingSources()).map((s) => s.accountId));
  for (const a of config.scanAccounts) ids.add(a);
  return [...ids];
}
