import { explorer, DIMENSIONS } from "@/lib/detail";
import { parseExplorer } from "@/lib/explorer-query";
import { csvResponse } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = Object.fromEntries(new URL(request.url).searchParams);
  const q = parseExplorer(sp);
  const { rows } = await explorer(q, { demo: sp.demo === "1" });
  const dim = DIMENSIONS[q.dim]?.label ?? `tag ${q.tag}`;
  return csvResponse(`finops-explorer-${q.dim}`, ["period", dim, "cost_usd"], rows.sort((a, b) => a.period.localeCompare(b.period) || b.cost - a.cost).map((r) => [r.period, r.key, r.cost.toFixed(2)]));
}
