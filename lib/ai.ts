import "server-only";
import { detailQuery, type DetailStatus } from "./detail";
import { DETAIL_TABLE, monthBack } from "./athena";
import { demoData } from "./demo";

/** AWS services billed as AI / ML usage. */
export const AI_SERVICES = [
  "AmazonBedrock", "AmazonSageMaker", "AmazonQ", "AmazonKendra", "AmazonComprehend", "AmazonRekognition",
  "AmazonTextract", "AmazonTranscribe", "AmazonPolly", "AmazonTranslate", "AmazonLex", "AmazonPersonalize", "AmazonBedrockAgentCore",
];
export const isAi = (service: string) => AI_SERVICES.includes(service) || /bedrock|sagemaker|anthropic|claude/i.test(service);

export type TokenKind = "Input tokens" | "Output tokens" | "Cache" | "Other";
export type AiModelRow = { month: string; service: string; model: string; kind: TokenKind; region: string; amount: number; cost: number };

const kindOf = (ut: string): TokenKind =>
  /cache/i.test(ut) ? "Cache" : /input|prompt/i.test(ut) ? "Input tokens" : /output|completion|response/i.test(ut) ? "Output tokens" : "Other";

/** Model name from a usage type such as "USE1-Claude3.5Sonnet-input-tokens". */
export function modelOf(ut: string): string {
  return ut
    .replace(/^[A-Z]{2,4}\d?-/, "")
    .replace(/[-_]?(cache[-_]?(read|write)?[-_]?)?(input|output|prompt|completion|response)[-_]?tokens?.*$/i, "")
    .replace(/[-_]?tokens?$/i, "")
    .replace(/[-_]+$/, "") || ut;
}

/** AI usage by model and token kind for this and last month (detailed bill export). */
export async function aiModels(opts: { demo?: boolean; force?: boolean } = {}): Promise<{ rows: AiModelRow[]; status: DetailStatus }> {
  if (opts.demo) return { rows: demoModels(), status: { available: true } };
  const list = AI_SERVICES.map((s) => `'${s}'`).join(", ");
  const { rows, status } = await detailQuery(
    `SELECT billing_period, line_item_product_code, line_item_usage_type, coalesce(product_region_code, ''), sum(line_item_usage_amount), sum(line_item_unblended_cost)
     FROM ${DETAIL_TABLE}
     WHERE billing_period >= '${monthBack(1)}' AND (line_item_product_code IN (${list}) OR lower(line_item_product_code) LIKE '%bedrock%')
       AND line_item_line_item_type IN ('Usage', 'DiscountedUsage', 'SavingsPlanCoveredUsage')
     GROUP BY 1, 2, 3, 4`,
    opts.force
  );
  return {
    rows: rows.map(([month, service, ut, region, amount, cost]) => ({ month, service, model: modelOf(ut), kind: kindOf(ut), region, amount: +amount || 0, cost: +cost || 0 })).filter((r) => r.cost || r.amount),
    status,
  };
}

function demoModels(): AiModelRow[] {
  const d = demoData();
  const months = [...new Set(d.monthly.map((r) => r.month))].sort().slice(-2);
  const mix: [string, number, number][] = [["Claude-Sonnet-4.5", 0.46, 0.003], ["Claude-Haiku-4.5", 0.18, 0.0008], ["Nova-Pro", 0.12, 0.0008], ["Titan-Embed-Text-v2", 0.06, 0.00002], ["Llama-3.3-70B", 0.08, 0.00072]];
  const out: AiModelRow[] = [];
  for (const m of months) {
    const bedrock = d.monthly.filter((r) => r.month === m && r.service === "AmazonBedrock").reduce((t, r) => t + r.cost, 0);
    for (const [model, share, inPrice] of mix) {
      const c = bedrock * share;
      out.push({ month: m, service: "AmazonBedrock", model, kind: "Input tokens", region: "us-east-1", amount: (c * 0.35) / inPrice, cost: c * 0.35 });
      out.push({ month: m, service: "AmazonBedrock", model, kind: "Output tokens", region: "us-east-1", amount: (c * 0.6) / (inPrice * 5), cost: c * 0.6 });
      out.push({ month: m, service: "AmazonBedrock", model, kind: "Cache", region: "us-east-1", amount: (c * 0.05) / (inPrice * 0.1), cost: c * 0.05 });
    }
    const sm = d.monthly.filter((r) => r.month === m && r.service === "AmazonSageMaker").reduce((t, r) => t + r.cost, 0);
    if (sm) out.push({ month: m, service: "AmazonSageMaker", model: "ml.g5.2xlarge endpoint", kind: "Other", region: "eu-west-1", amount: sm / 1.52, cost: sm });
  }
  return out;
}
