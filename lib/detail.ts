import "server-only";
import { config } from "./config";
import { billingSources, errText } from "./aws";
import { query, monthBack, tagSql, lit, DETAIL_TABLE, SUMMARY_TABLE } from "./athena";
import * as demo from "./demo-detail";
import { findDimension, dimSql } from "./dimensions";

/** Amortized ("effective") cost: Savings Plan / RI covered usage at its effective rate, unused commitment kept, negations dropped. */
const EFFECTIVE = `CASE line_item_line_item_type
  WHEN 'SavingsPlanCoveredUsage' THEN coalesce(savings_plan_savings_plan_effective_cost, 0)
  WHEN 'SavingsPlanRecurringFee' THEN coalesce(savings_plan_total_commitment_to_date, 0) - coalesce(savings_plan_used_commitment, 0)
  WHEN 'SavingsPlanNegation' THEN 0
  WHEN 'SavingsPlanUpfrontFee' THEN 0
  WHEN 'DiscountedUsage' THEN coalesce(reservation_effective_cost, 0)
  WHEN 'RIFee' THEN coalesce(reservation_unused_amortized_upfront_fee_for_billing_period, 0) + coalesce(reservation_unused_recurring_fee, 0)
  ELSE line_item_unblended_cost END`;

const CHARGE = `CASE
  WHEN line_item_line_item_type = 'Tax' THEN 'Tax'
  WHEN line_item_line_item_type IN ('Credit', 'Refund') OR line_item_line_item_type LIKE '%Discount%' THEN 'Credits'
  WHEN line_item_line_item_type IN ('RIFee', 'SavingsPlanRecurringFee', 'SavingsPlanUpfrontFee') THEN 'Commitments'
  WHEN line_item_line_item_type = 'Fee' THEN 'Fees'
  ELSE 'Usage' END`;

export type DetailStatus = { available: boolean; error?: string; missing?: boolean };

function isMissingTable(e: unknown) {
  return /does not exist|TABLE_NOT_FOUND|Table .* not found|EntityNotFound|cur2_detail/i.test(errText(e));
}

/** Runs the same detail query on every billing source and concatenates rows. */
export async function detailQuery(sql: string, force = false): Promise<{ rows: string[][]; status: DetailStatus }> {
  let sources: { accountId: string }[];
  try {
    sources = await billingSources();
  } catch (e) {
    return { rows: [], status: { available: false, error: `This app's AWS role could not be used: ${errText(e)}. Set the Amplify environment role (FinOpsHubComputeRole), then redeploy.` } };
  }
  const rows: string[][] = [];
  let status: DetailStatus = { available: true };
  for (const s of sources) {
    try {
      rows.push(...(await query(s.accountId, sql, force)));
    } catch (e) {
      status = isMissingTable(e)
        ? { available: false, missing: true, error: "The detailed bill export is not set up yet. Update the CloudFormation stack to the latest template (it adds finops_cur.cur2_detail); data arrives within 24 hours." }
        : { available: false, error: errText(e) };
    }
  }
  return { rows, status };
}

// ---------------- Allocation ----------------
export type AllocRow = { month: string; account: string; service: string; region: string; cc: string; charge: string; cost: number; effective: number };

export async function allocationRows(opts: { demo?: boolean; months?: number; force?: boolean } = {}): Promise<{ rows: AllocRow[]; status: DetailStatus }> {
  if (opts.demo) return { rows: demo.allocation(), status: { available: true } };
  const months = opts.months ?? 3;
  const { rows, status } = await detailQuery(
    `SELECT billing_period, line_item_usage_account_id, line_item_product_code, coalesce(product_region_code, ''),
            coalesce(${tagSql(config.allocationTag)}, ''), ${CHARGE}, sum(line_item_unblended_cost), sum(${EFFECTIVE})
     FROM ${DETAIL_TABLE}
     WHERE billing_period >= '${monthBack(months - 1)}'
     GROUP BY 1, 2, 3, 4, 5, 6`,
    opts.force
  );
  return {
    status,
    rows: rows.map(([month, account, service, region, cc, charge, cost, eff]) => ({
      month, account, service: service || "Other", region, cc, charge, cost: Number(cost) || 0, effective: Number(eff) || 0,
    })),
  };
}

// ---------------- Commitments ----------------
export type CommitRow = {
  month: string; type: string; eligible: boolean; unblended: number; onDemand: number; spEffective: number;
  spCommitment: number; spUsed: number; riEffective: number; riUnused: number; riAmortUpfront: number;
};

export async function commitmentRows(opts: { demo?: boolean; force?: boolean } = {}): Promise<{ rows: CommitRow[]; status: DetailStatus }> {
  if (opts.demo) return { rows: demo.commitments(), status: { available: true } };
  const { rows, status } = await detailQuery(
    `SELECT billing_period, line_item_line_item_type,
       (line_item_usage_type LIKE '%BoxUsage%' OR line_item_usage_type LIKE '%Fargate%' OR line_item_usage_type LIKE '%Lambda-GB-Second%'
        OR line_item_usage_type LIKE '%InstanceUsage%' OR line_item_usage_type LIKE '%NodeUsage%' OR line_item_usage_type LIKE '%HeavyUsage%'
        OR line_item_line_item_type IN ('SavingsPlanCoveredUsage', 'DiscountedUsage')) AS eligible,
       sum(line_item_unblended_cost), sum(coalesce(pricing_public_on_demand_cost, 0)),
       sum(coalesce(savings_plan_savings_plan_effective_cost, 0)), sum(coalesce(savings_plan_total_commitment_to_date, 0)),
       sum(coalesce(savings_plan_used_commitment, 0)), sum(coalesce(reservation_effective_cost, 0)),
       sum(coalesce(reservation_unused_amortized_upfront_fee_for_billing_period, 0) + coalesce(reservation_unused_recurring_fee, 0)),
       sum(coalesce(reservation_amortized_upfront_fee_for_billing_period, 0))
     FROM ${DETAIL_TABLE}
     WHERE billing_period >= '${monthBack(5)}'
     GROUP BY 1, 2, 3`,
    opts.force
  );
  return {
    status,
    rows: rows.map((r) => ({
      month: r[0], type: r[1], eligible: r[2] === "true", unblended: +r[3] || 0, onDemand: +r[4] || 0, spEffective: +r[5] || 0,
      spCommitment: +r[6] || 0, spUsed: +r[7] || 0, riEffective: +r[8] || 0, riUnused: +r[9] || 0, riAmortUpfront: +r[10] || 0,
    })),
  };
}

export type CommitMetrics = {
  month: string; coveredOnDemand: number; uncoveredOnDemand: number; coverage: number | null;
  spUtilisation: number | null; riUtilisation: number | null; savings: number; esr: number | null;
  spCommitment: number; riCommitment: number; unused: number;
};

export function commitmentMetrics(rows: CommitRow[]): CommitMetrics[] {
  const months = [...new Set(rows.map((r) => r.month))].sort();
  return months.map((month) => {
    const m = rows.filter((r) => r.month === month);
    const sum = (f: (r: CommitRow) => number, p: (r: CommitRow) => boolean) => m.filter(p).reduce((t, r) => t + f(r), 0);
    const coveredOnDemand = sum((r) => r.onDemand, (r) => r.type === "SavingsPlanCoveredUsage" || r.type === "DiscountedUsage");
    const uncoveredOnDemand = sum((r) => r.onDemand || r.unblended, (r) => r.type === "Usage" && r.eligible);
    const effectiveCovered = sum((r) => r.spEffective, (r) => r.type === "SavingsPlanCoveredUsage") + sum((r) => r.riEffective, (r) => r.type === "DiscountedUsage");
    const spCommitment = sum((r) => r.spCommitment, (r) => r.type === "SavingsPlanRecurringFee");
    const spUsed = sum((r) => r.spUsed, (r) => r.type === "SavingsPlanRecurringFee");
    const riCommitment = sum((r) => r.unblended + r.riAmortUpfront, (r) => r.type === "RIFee");
    const riUnused = sum((r) => r.riUnused, (r) => r.type === "RIFee");
    const unused = Math.max(0, spCommitment - spUsed) + riUnused;
    const eligible = coveredOnDemand + uncoveredOnDemand;
    const savings = coveredOnDemand - effectiveCovered - unused;
    return {
      month, coveredOnDemand, uncoveredOnDemand, coverage: eligible ? coveredOnDemand / eligible : null,
      spUtilisation: spCommitment ? spUsed / spCommitment : null,
      riUtilisation: riCommitment ? 1 - riUnused / riCommitment : null,
      savings, esr: eligible ? savings / eligible : null, spCommitment, riCommitment, unused,
    };
  });
}

// ---------------- Kubernetes (EKS) ----------------
export type EksRow = { month: string; cluster: string; service: string; cost: number };

export async function eksRows(opts: { demo?: boolean; force?: boolean } = {}): Promise<{ rows: EksRow[]; status: DetailStatus }> {
  if (opts.demo) return { rows: demo.eks(), status: { available: true } };
  const cluster = `coalesce(
      nullif(element_at(map_values(map_filter(resource_tags, (k, v) -> regexp_replace(lower(k), '[^a-z0-9]', '') IN
        ('awseksclustername', 'usereksclustername', 'eksclustername', 'userawseksclustername', 'useralphaeksctlioclustername'))), 1), ''),
      CASE WHEN line_item_product_code = 'AmazonEKS' THEN regexp_extract(line_item_resource_id, 'cluster/([^/]+)', 1) END)`;
  const { rows, status } = await detailQuery(
    `SELECT billing_period, ${cluster} AS cluster, line_item_product_code, sum(${EFFECTIVE})
     FROM ${DETAIL_TABLE}
     WHERE billing_period >= '${monthBack(2)}' AND ${cluster} IS NOT NULL
     GROUP BY 1, 2, 3`,
    opts.force
  );
  return { status, rows: rows.map(([month, c, service, cost]) => ({ month, cluster: c, service, cost: Number(cost) || 0 })) };
}

// ---------------- Cost Explorer ----------------
export const DIMENSIONS: Record<string, { label: string; col: string; summary?: string }> = {
  service: { label: "Service", col: "line_item_product_code", summary: "line_item_product_code" },
  account: { label: "Account", col: "line_item_usage_account_id", summary: "line_item_usage_account_id" },
  charge_type: { label: "Charge type", col: "line_item_line_item_type", summary: "line_item_line_item_type" },
  region: { label: "Region", col: "coalesce(nullif(product_region_code, ''), 'global')" },
  usage_type: { label: "Usage type", col: "line_item_usage_type" },
  instance_type: { label: "Instance type", col: "coalesce(nullif(product_instance_type, ''), '(not an instance)')" },
  cost_centre: { label: "Cost centre", col: `coalesce(nullif(${tagSql(config.allocationTag)}, ''), '(untagged)')` },
};

export type ExplorerQuery = { dim: string; tag?: string; gran: "day" | "month"; range: number; metric: "unblended" | "effective"; filterService?: string; filterAccount?: string };
export type ExplorerRow = { period: string; key: string; cost: number };

export async function explorer(q: ExplorerQuery, opts: { demo?: boolean } = {}): Promise<{ rows: ExplorerRow[]; status: DetailStatus; usedSummary: boolean }> {
  if (opts.demo) return { rows: demo.explorer(q), status: { available: true }, usedSummary: false };
  const tagOk = q.tag && /^[\w.:/+=@ -]{1,64}$/.test(q.tag);
  const rule = q.dim.startsWith("rule:") ? findDimension(q.dim.slice(5)) : undefined;
  const dim = q.dim === "tag" && tagOk ? { col: `coalesce(nullif(${tagSql(q.tag!)}, ''), '(untagged)')` }
    : rule ? { col: dimSql(rule), summary: dimSql(rule) }
    : DIMENSIONS[q.dim] ?? DIMENSIONS.service;
  const period = q.gran === "day" ? "date_format(line_item_usage_start_date, '%Y-%m-%d')" : "billing_period";
  const where = [
    q.gran === "day" ? `billing_period >= '${monthBack(Math.ceil(q.range / 30) + 1)}' AND line_item_usage_start_date >= date_add('day', -${q.range}, current_date)` : `billing_period >= '${monthBack(q.range - 1)}'`,
    q.filterService ? `line_item_product_code = ${lit(q.filterService)}` : "",
    q.filterAccount ? `line_item_usage_account_id = ${lit(q.filterAccount)}` : "",
  ].filter(Boolean).join(" AND ");
  const metric = q.metric === "effective" ? `sum(${EFFECTIVE})` : "sum(line_item_unblended_cost)";
  const sql = (table: string, col: string, m: string) => `SELECT ${period}, ${col}, ${m} FROM ${table} WHERE ${where} GROUP BY 1, 2`;
  const r = await detailQuery(sql(DETAIL_TABLE, dim.col, metric));
  if (!r.status.available && "summary" in dim && dim.summary && q.metric === "unblended") {
    try {
      const sources = await billingSources();
      const rows: string[][] = [];
      for (const s of sources) rows.push(...(await query(s.accountId, sql(SUMMARY_TABLE, dim.summary, "sum(line_item_unblended_cost)"))));
      return { rows: rows.map(([p, k, c]) => ({ period: p, key: k || "(none)", cost: +c || 0 })), status: r.status, usedSummary: true };
    } catch (e) {
      return { rows: [], status: { available: false, error: errText(e) }, usedSummary: false };
    }
  }
  return { rows: r.rows.map(([p, k, c]) => ({ period: p, key: k || "(none)", cost: +c || 0 })), status: r.status, usedSummary: false };
}

/** Regions that appear in the bill (for scans), falling back to config.scanRegions or us-east-1. */
export async function billedRegions(): Promise<string[]> {
  if (config.scanRegions.length) return config.scanRegions;
  try {
    const { rows } = await detailQuery(
      `SELECT DISTINCT product_region_code FROM ${DETAIL_TABLE} WHERE billing_period >= '${monthBack(1)}' AND product_region_code LIKE '%-%-%' AND line_item_unblended_cost > 0`
    );
    const regions = rows.map((r) => r[0]).filter((r) => /^[a-z]{2}(-gov)?-[a-z]+-\d$/.test(r));
    if (regions.length) return regions.sort();
  } catch { /* fall through */ }
  return [];
}
