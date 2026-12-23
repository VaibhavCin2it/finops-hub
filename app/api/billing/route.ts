import { getCosts } from "@/lib/costs";
import { analyse } from "@/lib/analytics";
import { billingCentres } from "@/lib/billing";
import { findDimension } from "@/lib/dimensions";
import { config } from "@/lib/config";
import { csvResponse } from "@/lib/csv";
import { workbook } from "@/lib/xlsx";
import { monthsBack } from "@/lib/periods";

export const dynamic = "force-dynamic";

/** Invoice lines per billing centre (dimension value × account × service), with markup. */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const demo = sp.get("demo") === "1";
  const data = await getCosts({ demo });
  const a = analyse(data);
  const dim = findDimension(sp.get("dim") ?? config.billing.dimension, demo);
  if (!dim) return new Response("No rule-based dimensions configured", { status: 404 });
  const months = monthsBack(6);
  const month = months.includes(sp.get("month") ?? "") ? sp.get("month")! : a.thisMonth;
  const { centres } = billingCentres(data, dim, month, demo);
  const lines = centres.flatMap((c) => c.lines.map((l) => {
    const markup = Math.max(0, l.cost) * (c.markupPct / 100);
    return [month, c.value, l.account, l.accountName, l.service, +l.cost.toFixed(2), c.markupPct, +markup.toFixed(2), +(l.cost + markup).toFixed(2), "USD"];
  }));
  const header = ["billing_period", dim.name.toLowerCase().replace(/\W+/g, "_"), "account_id", "account_name", "service", "cost", "markup_pct", "markup", "amount", "currency"];
  const safe = dim.name.replace(/[^\w-]+/g, "-");
  if (sp.get("format") === "xlsx") {
    const buf = workbook([
      { name: "Summary", title: `AWS ${dim.name} statement ${month}`,
        columns: [{ header: dim.name, width: 28 }, { header: "Accounts", width: 10, format: "int" }, { header: "Usage", width: 14, format: "money" }, { header: "Credits", width: 14, format: "money" }, { header: "Tax", width: 12, format: "money" }, { header: "Cost", width: 14, format: "money" }, { header: "Markup %", width: 10, format: "num" }, { header: "Markup", width: 12, format: "money" }, { header: "To rebill", width: 14, format: "money" }],
        rows: centres.map((c) => [c.value, c.accounts.length, ...[c.usage, c.credits, c.tax, c.base].map((v) => +v.toFixed(2)), c.markupPct, +c.markup.toFixed(2), +c.rebill.toFixed(2)]) },
      { name: "Invoice lines", title: `Invoice lines ${month}`,
        columns: [{ header: "Period", width: 10 }, { header: dim.name, width: 24 }, { header: "Account ID", width: 15 }, { header: "Account", width: 26 }, { header: "Service", width: 26 }, { header: "Cost", width: 13, format: "money" }, { header: "Markup %", width: 10, format: "num" }, { header: "Markup", width: 12, format: "money" }, { header: "Amount", width: 13, format: "money" }, { header: "Currency", width: 9 }],
        rows: lines },
    ]);
    return new Response(new Uint8Array(buf), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="aws-${safe}-statement-${month}.xlsx"` } });
  }
  return csvResponse(`aws-${safe}-invoice-lines-${month}`, header, lines);
}
