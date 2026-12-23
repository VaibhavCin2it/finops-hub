import "server-only";
import { config } from "./config";
import { billingSources, errText } from "./aws";
import { query, monthBack, SUMMARY_TABLE } from "./athena";
import { demoData } from "./demo";

/** One row per account, billing month, service and charge type. */
export type MonthRow = { account: string; month: string; service: string; type: string; cost: number };
/** One row per account and day (last 95 days). */
export type DayRow = { account: string; day: string; cost: number };
/** One row per account, service and day (last 95 days). */
export type DaySvcRow = { account: string; day: string; service: string; cost: number };
export type SourceStatus = { accountId: string; name: string; ok: boolean; error?: string; note?: string; accounts?: string[] };
export type CostData = {
  monthly: MonthRow[];
  daily: DayRow[];
  dailySvc: DaySvcRow[];
  billNames: Record<string, string>;
  sources: SourceStatus[];
  fetchedAt: string;
  demo: boolean;
};

async function readSource(accountId: string, force: boolean) {
  // Query 1: months x account x service x charge type
  const mRows = await query(
    accountId,
    `SELECT line_item_usage_account_id, max(line_item_usage_account_name), billing_period,
            line_item_product_code, line_item_line_item_type, sum(line_item_unblended_cost)
     FROM ${SUMMARY_TABLE}
     WHERE billing_period >= '${monthBack(Math.max(config.monthsToShow, 13) - 1)}'
     GROUP BY 1, 3, 4, 5`,
    force
  );
  const monthly: MonthRow[] = [];
  const billNames: Record<string, string> = {};
  for (const [account, name, month, service, type, cost] of mRows) {
    const c = Number(cost);
    if (!account || !Number.isFinite(c)) continue;
    if (name) billNames[account] = name;
    monthly.push({ account, month, service: service || "Other", type: type || "Usage", cost: c });
  }

  // Query 2: days x account x service for the last 95 days (charts, anomaly detection, forecast)
  let dailySvc: DaySvcRow[] = [];
  let note: string | undefined;
  try {
    const dRows = await query(
      accountId,
      `SELECT line_item_usage_account_id, date_format(line_item_usage_start_date, '%Y-%m-%d'), line_item_product_code, sum(line_item_unblended_cost)
       FROM ${SUMMARY_TABLE}
       WHERE billing_period >= '${monthBack(4)}'
         AND line_item_usage_start_date >= date_add('day', -95, current_date)
         AND line_item_line_item_type NOT IN ('Tax', 'Credit', 'Refund')
       GROUP BY 1, 2, 3`,
      force
    );
    dailySvc = dRows
      .map(([account, day, service, cost]) => ({ account, day, service: service || "Other", cost: Number(cost) }))
      .filter((r) => r.account && r.day && Number.isFinite(r.cost));
  } catch (e) {
    note = "Daily data unavailable: update the CloudFormation stack to the latest template (daily granularity).";
    console.error(accountId, e);
  }
  return { monthly, dailySvc, billNames, note };
}

export function sumDaily(dailySvc: DaySvcRow[]): DayRow[] {
  const m = new Map<string, DayRow>();
  for (const r of dailySvc) {
    const k = r.account + "|" + r.day;
    const e = m.get(k);
    if (e) e.cost += r.cost;
    else m.set(k, { account: r.account, day: r.day, cost: r.cost });
  }
  return [...m.values()];
}

export async function getCosts(opts: { force?: boolean; demo?: boolean } = {}): Promise<CostData> {
  if (opts.demo) return demoData();
  const data: CostData = { monthly: [], daily: [], dailySvc: [], billNames: {}, sources: [], fetchedAt: new Date().toISOString(), demo: false };
  let sources: { accountId: string; name: string }[];
  try {
    sources = await billingSources();
  } catch (e) {
    data.sources.push({ accountId: "unknown", name: "This app's AWS role", ok: false, error: `${errText(e)}. Set the Amplify environment role, then redeploy.` });
    return data;
  }
  const results = await Promise.allSettled(sources.map((s) => readSource(s.accountId, !!opts.force)));
  // An account can appear in two exports (its own and the organization's): keep the first source that has it.
  const ownerOf = new Map<string, number>();
  results.forEach((r, i) => {
    if (r.status === "fulfilled") for (const m of r.value.monthly) if (!ownerOf.has(m.account)) ownerOf.set(m.account, i);
  });
  results.forEach((r, i) => {
    const s = sources[i];
    if (r.status === "fulfilled") {
      data.monthly.push(...r.value.monthly.filter((m) => ownerOf.get(m.account) === i));
      data.dailySvc.push(...r.value.dailySvc.filter((m) => (ownerOf.get(m.account) ?? i) === i));
      Object.assign(data.billNames, r.value.billNames);
      data.sources.push({ accountId: s.accountId, name: s.name, ok: true, note: r.value.note, accounts: [...ownerOf].filter(([, j]) => j === i).map(([a]) => a) });
    } else {
      data.sources.push({ accountId: s.accountId, name: s.name, ok: false, error: errText(r.reason) });
    }
  });
  data.daily = sumDaily(data.dailySvc);
  return data;
}

/** Display name for an account. */
export function accountName(data: Pick<CostData, "billNames">, id: string) {
  return config.accounts[id]?.name ?? data.billNames[id] ?? id;
}
