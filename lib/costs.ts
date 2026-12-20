import "server-only";
import { STSClient, AssumeRoleCommand, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import {
  AthenaClient,
  StartQueryExecutionCommand,
  GetQueryExecutionCommand,
  GetQueryResultsCommand,
} from "@aws-sdk/client-athena";
import { config } from "./config";

export type Month = { month: string; total: number; services: { service: string; amount: number }[] };
export type AccountCosts = { accountId: string; billName: string; sourceAccountId: string; months: Month[] };
export type SourceStatus = { accountId: string; name: string; ok: boolean; error?: string };
export type CostData = { accounts: AccountCosts[]; sources: SourceStatus[]; fetchedAt: string };

const ROLE_NAME = "FinOpsAthenaRole";
const WORKGROUP = "finops";
const TABLE = "finops_cur.cur2";

const sts = new STSClient({ region: process.env.AWS_REGION ?? config.athenaRegion });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let cache: { at: number; data: CostData } | null = null;

async function athenaFor(accountId: string): Promise<AthenaClient> {
  const { Credentials: c } = await sts.send(
    new AssumeRoleCommand({
      RoleArn: `arn:aws:iam::${accountId}:role/${ROLE_NAME}`,
      RoleSessionName: "finops-hub",
      DurationSeconds: 900,
    })
  );
  if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) throw new Error("AssumeRole returned no credentials");
  return new AthenaClient({
    region: config.athenaRegion,
    credentials: { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken },
  });
}

async function runQuery(athena: AthenaClient, sql: string): Promise<string[][]> {
  const { QueryExecutionId } = await athena.send(new StartQueryExecutionCommand({ QueryString: sql, WorkGroup: WORKGROUP }));
  if (!QueryExecutionId) throw new Error("Athena did not start the query");
  for (let i = 0; i < 60; i++) {
    await sleep(Math.min(500 + i * 250, 2000));
    const q = await athena.send(new GetQueryExecutionCommand({ QueryExecutionId }));
    const state = q.QueryExecution?.Status?.State;
    if (state === "SUCCEEDED") break;
    if (state === "FAILED" || state === "CANCELLED") {
      throw new Error(`Athena ${state}: ${q.QueryExecution?.Status?.StateChangeReason ?? "no reason given"}`);
    }
    if (i === 59) throw new Error("Athena query timed out");
  }
  const rows: string[][] = [];
  let token: string | undefined;
  let header = true;
  do {
    const page = await athena.send(new GetQueryResultsCommand({ QueryExecutionId, NextToken: token, MaxResults: 1000 }));
    for (const r of page.ResultSet?.Rows ?? []) {
      if (header) { header = false; continue; }
      rows.push((r.Data ?? []).map((d) => d.VarCharValue ?? ""));
    }
    token = page.NextToken;
  } while (token);
  return rows;
}

function firstPeriod(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (config.monthsToShow - 1), 1)).toISOString().slice(0, 7);
}

// ONE small Athena query per billing source: cost by account, month and service.
async function readSource(sourceAccountId: string): Promise<AccountCosts[]> {
  const athena = await athenaFor(sourceAccountId);
  const rows = await runQuery(
    athena,
    `SELECT line_item_usage_account_id, max(line_item_usage_account_name), billing_period,
            line_item_product_code, sum(line_item_unblended_cost)
     FROM ${TABLE}
     WHERE billing_period >= '${firstPeriod()}'
     GROUP BY 1, 3, 4`
  );
  const byAccount = new Map<string, { billName: string; months: Map<string, Month> }>();
  for (const [acct, name, period, service, costStr] of rows) {
    const amount = Number(costStr);
    if (!acct || !Number.isFinite(amount)) continue;
    const a = byAccount.get(acct) ?? { billName: name || acct, months: new Map<string, Month>() };
    const m = a.months.get(period) ?? { month: period, total: 0, services: [] };
    if (Math.abs(amount) >= 0.005) m.services.push({ service: service || "Other", amount });
    m.total += amount;
    a.months.set(period, m);
    byAccount.set(acct, a);
  }
  return [...byAccount.entries()].map(([accountId, a]) => ({
    accountId,
    billName: a.billName,
    sourceAccountId,
    months: [...a.months.values()]
      .map((m) => ({ ...m, total: Math.round(m.total * 100) / 100, services: m.services.sort((x, y) => y.amount - x.amount) }))
      .sort((x, y) => x.month.localeCompare(y.month)),
  }));
}

export async function getCosts(force = false): Promise<CostData> {
  if (!force && cache && Date.now() - cache.at < config.cacheMinutes * 60_000) return cache.data;

  // No billing sources listed? Use the account this app runs in.
  let sources = config.billingSources;
  if (!sources.length) {
    try {
      const me = (await sts.send(new GetCallerIdentityCommand({}))).Account;
      sources = me ? [{ accountId: me, name: "This account" }] : [];
    } catch (e) {
      const error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      return {
        accounts: [],
        sources: [{ accountId: "unknown", name: "This app's AWS role", ok: false, error: `${error}. Set the Amplify environment role (Step 4 of the guide), then redeploy.` }],
        fetchedAt: new Date().toISOString(),
      };
    }
  }

  const accounts: AccountCosts[] = [];
  const statuses: SourceStatus[] = [];
  for (const s of sources) {
    try {
      accounts.push(...(await readSource(s.accountId)));
      statuses.push({ accountId: s.accountId, name: s.name ?? s.accountId, ok: true });
    } catch (e) {
      statuses.push({
        accountId: s.accountId,
        name: s.name ?? s.accountId,
        ok: false,
        error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
      });
    }
  }
  const data = { accounts, sources: statuses, fetchedAt: new Date().toISOString() };
  // Cache only when at least one source worked, so a fix shows up on the next page load.
  if (statuses.some((s) => s.ok)) cache = { at: Date.now(), data };
  return data;
}
