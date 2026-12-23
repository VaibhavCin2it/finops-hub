import type { AllocRow } from "./detail";

/** FOCUS 1.0 ChargeCategory for our charge groups. */
const CATEGORY: Record<string, string> = { Usage: "Usage", Commitments: "Purchase", Fees: "Purchase", Tax: "Tax", Credits: "Credit" };

export type FocusRow = {
  BillingPeriodStart: string; SubAccountId: string; SubAccountName: string; ServiceName: string; ChargeCategory: string;
  RegionId: string; BilledCost: number; EffectiveCost: number; BillingCurrency: string; ProviderName: string; Tags?: string;
};

export function toFocus(rows: AllocRow[], name: (id: string) => string, tagKey: string): FocusRow[] {
  const m = new Map<string, FocusRow>();
  for (const r of rows) {
    const k = [r.month, r.account, r.service, r.charge, r.region, r.cc].join("|");
    const e = m.get(k);
    if (e) { e.BilledCost += r.cost; e.EffectiveCost += r.effective; continue; }
    m.set(k, {
      BillingPeriodStart: `${r.month}-01T00:00:00Z`, SubAccountId: r.account, SubAccountName: name(r.account), ServiceName: r.service,
      ChargeCategory: CATEGORY[r.charge] ?? "Usage", RegionId: r.region, BilledCost: r.cost, EffectiveCost: r.effective,
      BillingCurrency: "USD", ProviderName: "AWS", Tags: r.cc ? JSON.stringify({ [tagKey]: r.cc }) : "",
    });
  }
  return [...m.values()].sort((a, b) => b.BillingPeriodStart.localeCompare(a.BillingPeriodStart) || b.EffectiveCost - a.EffectiveCost);
}

/** Athena view that exposes the detailed CUR 2.0 table with FOCUS 1.0 column names. */
export const FOCUS_VIEW_SQL = `CREATE OR REPLACE VIEW finops_cur.focus_v AS
SELECT
  date_parse(billing_period || '-01', '%Y-%m-%d')            AS BillingPeriodStart,
  line_item_usage_start_date                                 AS ChargePeriodStart,
  line_item_usage_account_id                                 AS SubAccountId,
  line_item_usage_account_name                               AS SubAccountName,
  line_item_product_code                                     AS ServiceName,
  CASE WHEN line_item_line_item_type = 'Tax' THEN 'Tax'
       WHEN line_item_line_item_type IN ('Credit', 'Refund') THEN 'Credit'
       WHEN line_item_line_item_type IN ('RIFee', 'SavingsPlanRecurringFee', 'SavingsPlanUpfrontFee', 'Fee') THEN 'Purchase'
       ELSE 'Usage' END                                      AS ChargeCategory,
  product_region_code                                        AS RegionId,
  line_item_resource_id                                      AS ResourceId,
  line_item_usage_type                                       AS SkuMeter,
  line_item_usage_amount                                     AS ConsumedQuantity,
  line_item_unblended_cost                                   AS BilledCost,
  pricing_public_on_demand_cost                              AS ListCost,
  CASE line_item_line_item_type
    WHEN 'SavingsPlanCoveredUsage' THEN savings_plan_savings_plan_effective_cost
    WHEN 'DiscountedUsage' THEN reservation_effective_cost
    WHEN 'SavingsPlanNegation' THEN 0
    ELSE line_item_unblended_cost END                        AS EffectiveCost,
  'USD'                                                      AS BillingCurrency,
  'AWS'                                                      AS ProviderName,
  resource_tags                                              AS Tags
FROM finops_cur.cur2_detail;`;
