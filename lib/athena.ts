import "server-only";
import { AthenaClient, StartQueryExecutionCommand, GetQueryExecutionCommand, GetQueryResultsCommand } from "@aws-sdk/client-athena";
import { config } from "./config";
import { clientFor } from "./aws";
import { memo } from "./cache";

export const WORKGROUP = "finops";
export const SUMMARY_TABLE = "finops_cur.cur2";
export const DETAIL_TABLE = "finops_cur.cur2_detail";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run one Athena query in a payer account (cached for cacheMinutes). Rows exclude the header. */
export function query(accountId: string, sql: string, force = false): Promise<string[][]> {
  return memo(`athena:${accountId}:${sql}`, config.cacheMinutes * 60_000, async () => {
    const athena = await clientFor(AthenaClient, accountId, config.athenaRegion);
    const { QueryExecutionId } = await athena.send(new StartQueryExecutionCommand({ QueryString: sql, WorkGroup: WORKGROUP }));
    if (!QueryExecutionId) throw new Error("Athena did not start the query");
    for (let i = 0; ; i++) {
      await sleep(Math.min(400 + i * 200, 1500));
      const q = await athena.send(new GetQueryExecutionCommand({ QueryExecutionId }));
      const state = q.QueryExecution?.Status?.State;
      if (state === "SUCCEEDED") break;
      if (state === "FAILED" || state === "CANCELLED") {
        throw new Error(`Athena ${state}: ${q.QueryExecution?.Status?.StateChangeReason ?? "no reason given"}`);
      }
      if (i >= 80) throw new Error("Athena query timed out");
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
    } while (token && rows.length < 200_000);
    return rows;
  }, force);
}

/** First day of the month `back` months ago, as yyyy-MM. */
export const monthBack = (back: number) => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

/** SQL: value of a resource tag, matched case- and punctuation-insensitively (CUR 2.0 keys look like user_CostCentre). */
export function tagSql(tagKey: string) {
  const k = tagKey.toLowerCase().replace(/[^a-z0-9]/g, "");
  return `element_at(map_values(map_filter(resource_tags, (k, v) -> regexp_replace(lower(k), '[^a-z0-9]', '') IN ('user${k}', '${k}'))), 1)`;
}

/** Safe literal for SQL (only letters, digits, - _ . : / and spaces). */
export const lit = (s: string) => `'${s.replace(/[^\w\-.:/ ]/g, "")}'`;
