import { tagScan } from "@/lib/governance";
import { csvResponse } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { resources } = await tagScan({ demo: new URL(request.url).searchParams.get("demo") === "1" });
  return csvResponse("finops-untagged",
    ["arn", "type", "account_id", "region", "missing_tags", "existing_tags"],
    resources.filter((r) => r.missing.length).map((r) => [r.arn, r.type, r.account, r.region, r.missing.join(" "), Object.entries(r.tags).map(([k, v]) => `${k}=${v}`).join("; ")]));
}
