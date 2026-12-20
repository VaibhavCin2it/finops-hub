import { getCosts } from "@/lib/costs";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

// CSV of every month x account x service x charge type, for Excel or Google Sheets.
export async function GET(request: Request) {
  const demo = new URL(request.url).searchParams.get("demo") === "1";
  const data = await getCosts({ demo });
  const esc = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = ["month,account_id,account_name,service,charge_type,cost_usd"];
  for (const r of [...data.monthly].sort((x, y) => x.month.localeCompare(y.month) || x.account.localeCompare(y.account))) {
    const name = config.accounts[r.account]?.name ?? data.billNames[r.account] ?? "";
    lines.push([r.month, r.account, name, r.service, r.type, r.cost.toFixed(2)].map(esc).join(","));
  }
  return new Response(lines.join("\n") + "\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="finops-costs-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
