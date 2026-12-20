import "server-only";
import { STSClient, AssumeRoleCommand, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import {
  AthenaClient,
  StartQueryExecutionCommand,
  GetQueryExecutionCommand,
  GetQueryResultsCommand,
} from "@aws-sdk/client-athena";
import { config } from "./config";
import { demoData } from "./demo";

/** One row per account, billing month, service and charge type. */
export type MonthRow = { account: string; month: string; service: string; type: string; cost: number };
/** One row per account and day (last 60 days). */
export type DayRow = { account: string; day: string; cost: number };
export type SourceStatus = { accountId: string; name: string; ok: boolean; error?: string; note?: string };
export type CostData = {
  monthly: MonthRow[];
  daily: DayRow[];
  billNames: Record<string, string>;
  sources: SourceStatus[];
  fetchedAt: string;
  demo: boolean;
};

const ROLE_NAME = "FinOpsAthenaRole";
const WORKGROUP = "finops";
const TABLE = "finops_cur.cur2";

const sts = new STSClient({ region: process.env.AWS_REGION ?? config.athenaRegion });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let cache: { at: number; data: CostData } | null = null;

async function athenaFor(accountId: string): Promise<AthenaClient> {
  const { Credentials: c } = await sts.send(
    new AssumeRoleCommand({ RoleArn: `arn:aws:iam::${accountId}:role/${ROLE_NAME}`, RoleSessionName: "finops-hub", DurationSeconds: 900 })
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
  for (let i = 0; ; i++) {
    await sleep(Math.min(500 + i * 250, 2000));
    const q = await athena.send(new GetQueryExecutionCommand({ QueryExecutionId }));
    const state = q.QueryExecution?.Status?.State;
    if (state === "SUCCEEDED") break;
    if (state === "FAILED" || state === "CANCELLED") {
      throw new Error(`Athena ${state}: ${q.QueryExecution?.Status?.StateChangeReason ?? "no reason given"}`);
    }
    if (i >= 60) throw new Error("Athena query timed out");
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

const monthStart = (back: number) => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

async function readSource(sourceAccountId: string) {
  const athena = await athenaFor(sourceAccountId);

  // Query 1: months x account x service x charge type (small; drives cards, trends, tables)
  const mRows = await runQuery(
    athena,
    `SELECT line_item_usage_account_id, max(line_item_usage_account_name), billing_period,
            line_item_product_code, line_item_line_item_type, sum(line_item_unblended_cost)
     FROM ${TABLE}
     WHERE billing_period >= '${monthStart(config.monthsToShow - 1)}'
     GROUP BY 1, 3, 4, 5`
  );
  const monthly: MonthRow[] = [];
  const billNames: Record<string, string> = {};
  for (const [account, name, month, service, type, cost] of mRows) {
    const c = Number(cost);
    if (!account || !Number.isFinite(c)) continue;
    if (name) billNames[account] = name;
    monthly.push({ account, month, service: service || "Other", type: type || "Usage", cost: c });
  }

  // Query 2: days x account for the last 60 days (daily chart, spike detection, forecast)
  let daily: DayRow[] = [];
  let note: string | undefined;
  try {
    const dRows = await runQuery(
      athena,
      `SELECT line_item_usage_account_id, date_format(line_item_usage_start_date, '%Y-%m-%d'), sum(line_item_unblended_cost)
       FROM ${TABLE}
       WHERE billing_period >= '${monthStart(2)}'
         AND line_item_usage_start_date >= date_add('day', -60, current_date)
       GROUP BY 1, 2`
    );
    daily = dRows
      .map(([account, day, cost]) => ({ account, day, cost: Number(cost) }))
      .filter((r) => r.account && r.day && Number.isFinite(r.cost));
  } catch (e) {
    note = "Daily data unavailable: update the CloudFormation stack to the latest template (daily granularity).";
    console.error(sourceAccountId, e);
  }
  return { monthly, daily, billNames, note };
}

export async function getCosts(opts: { force?: boolean; demo?: boolean } = {}): Promise<CostData> {
  if (opts.demo) return demoData();
  if (!opts.force && cache && Date.now() - cache.at < config.cacheMinutes * 60_000) return cache.data;

  let sources = config.billingSources;
  if (!sources.length) {
    try {
      const me = (await sts.send(new GetCallerIdentityCommand({}))).Account;
      sources = me ? [{ accountId: me, name: "This account" }] : [];
    } catch (e) {
      const error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      return {
        monthly: [], daily: [], billNames: {}, demo: false, fetchedAt: new Date().toISOString(),
        sources: [{ accountId: "unknown", name: "This app's AWS role", ok: false, error: `${error}. Set the Amplify environment role, then redeploy.` }],
      };
    }
  }

  const data: CostData = { monthly: [], daily: [], billNames: {}, sources: [], fetchedAt: new Date().toISOString(), demo: false };
  for (const s of sources) {
    try {
      const r = await readSource(s.accountId);
      data.monthly.push(...r.monthly);
      data.daily.push(...r.daily);
      Object.assign(data.billNames, r.billNames);
      data.sources.push({ accountId: s.accountId, name: s.name ?? s.accountId, ok: true, note: r.note });
    } catch (e) {
      data.sources.push({
        accountId: s.accountId, name: s.name ?? s.accountId, ok: false,
        error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
      });
    }
  }
  if (data.sources.some((s) => s.ok)) cache = { at: Date.now(), data };
  return data;
}
