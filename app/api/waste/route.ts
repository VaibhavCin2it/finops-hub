import { wasteScan } from "@/lib/optimize";
import { csvResponse } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { items } = await wasteScan({ demo: new URL(request.url).searchParams.get("demo") === "1" });
  return csvResponse("finops-waste",
    ["type", "resource_id", "name", "account_id", "region", "detail", "age_days", "monthly_cost_usd"],
    items.map((w) => [w.kind, w.resourceId, w.name, w.account, w.region, w.detail, w.ageDays ?? "", w.monthly.toFixed(2)]));
}
