import { allocationRows } from "@/lib/detail";
import { getCosts, accountName } from "@/lib/costs";
import { toFocus } from "@/lib/focus";
import { config } from "@/lib/config";
import { csvResponse } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const demo = new URL(request.url).searchParams.get("demo") === "1";
  const [{ rows }, costs] = await Promise.all([allocationRows({ demo }), getCosts({ demo })]);
  const f = toFocus(rows, (id) => accountName(costs, id), config.allocationTag);
  return csvResponse("focus-aws",
    ["BillingPeriodStart", "ProviderName", "SubAccountId", "SubAccountName", "ServiceName", "ChargeCategory", "RegionId", "BilledCost", "EffectiveCost", "BillingCurrency", "Tags"],
    f.map((r) => [r.BillingPeriodStart, r.ProviderName, r.SubAccountId, r.SubAccountName, r.ServiceName, r.ChargeCategory, r.RegionId, r.BilledCost.toFixed(4), r.EffectiveCost.toFixed(4), r.BillingCurrency, r.Tags ?? ""]));
}
