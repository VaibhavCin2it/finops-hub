import { hubRecommendations } from "@/lib/optimize";
import { csvResponse } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { recs } = await hubRecommendations({ demo: new URL(request.url).searchParams.get("demo") === "1" });
  return csvResponse("finops-recommendations",
    ["action", "resource_type", "resource_id", "account_id", "region", "current", "recommended", "monthly_cost_usd", "monthly_savings_usd", "savings_pct", "effort", "restart_needed"],
    recs.map((r) => [r.action, r.resourceType, r.resourceId, r.account, r.region, r.current, r.recommended, r.cost.toFixed(2), r.savings.toFixed(2), r.savingsPct.toFixed(1), r.effort, r.restart ? "yes" : "no"]));
}
