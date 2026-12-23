import "server-only";
import { detailQuery, type DetailStatus } from "./detail";
import { DETAIL_TABLE, monthBack } from "./athena";
import { demoData } from "./demo";
import { hubRecommendations } from "./optimize";
import { within } from "./within";

const ELIGIBLE = `(line_item_usage_type LIKE '%BoxUsage%' OR line_item_usage_type LIKE '%Fargate%' OR line_item_usage_type LIKE '%Lambda-GB-Second%')`;

export type PlannerData = { days: string[]; eligible: number[]; existingHourly: number; defaultDiscount: number; discountSource: string; status: DetailStatus };

/** Daily on-demand-equivalent cost that a Compute Savings Plan could cover (EC2, Fargate, Lambda), last 60 days. */
export async function plannerData(opts: { demo?: boolean; force?: boolean } = {}): Promise<PlannerData> {
  const recs = await within(hubRecommendations(opts), 8000);
  const sp = recs?.recs.find((r) => /SavingsPlans/.test(r.resourceType) && r.savingsPct > 0);
  const defaultDiscount = sp ? Math.round(Math.min(60, Math.max(5, sp.savingsPct))) : 25;
  const discountSource = sp ? "from your Cost Optimization Hub Savings Plan recommendation" : "a typical starting point; check AWS pricing for your term and payment option";
  if (opts.demo) {
    const d = demoData();
    const byDay = new Map<string, number>();
    for (const r of d.dailySvc) if (["AmazonEC2", "AWSLambda", "AmazonECS"].includes(r.service)) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.cost * 1.25);
    const days = [...byDay.keys()].sort().slice(-60);
    return { days, eligible: days.map((x) => +(byDay.get(x) ?? 0).toFixed(2)), existingHourly: 1.4, defaultDiscount, discountSource, status: { available: true } };
  }
  const { rows, status } = await detailQuery(
    `SELECT date_format(line_item_usage_start_date, '%Y-%m-%d'),
       sum(CASE WHEN line_item_line_item_type IN ('SavingsPlanCoveredUsage', 'DiscountedUsage') AND ${ELIGIBLE} THEN coalesce(pricing_public_on_demand_cost, 0)
                WHEN line_item_line_item_type = 'Usage' AND ${ELIGIBLE} THEN coalesce(nullif(pricing_public_on_demand_cost, 0), line_item_unblended_cost)
                ELSE 0 END),
       sum(CASE WHEN line_item_line_item_type = 'SavingsPlanRecurringFee' THEN coalesce(savings_plan_total_commitment_to_date, 0) ELSE 0 END)
     FROM ${DETAIL_TABLE}
     WHERE billing_period >= '${monthBack(2)}' AND line_item_usage_start_date >= date_add('day', -60, current_date)
       AND line_item_usage_start_date < current_date
     GROUP BY 1 ORDER BY 1`,
    opts.force
  );
  const parsed = rows.map(([day, e, c]) => ({ day, e: +e || 0, c: +c || 0 })).filter((r) => r.day);
  const last7 = parsed.slice(-7);
  const existingHourly = last7.length ? last7.reduce((t, r) => t + r.c, 0) / last7.length / 24 : 0;
  return { days: parsed.map((r) => r.day), eligible: parsed.map((r) => +r.e.toFixed(2)), existingHourly, defaultDiscount, discountSource, status };
}
