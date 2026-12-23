import { allocationRows } from "@/lib/detail";
import { allocate, journal } from "@/lib/allocation";
import { config } from "@/lib/config";
import { csvResponse } from "@/lib/csv";
import { workbook } from "@/lib/xlsx";
import { monthsBack } from "@/lib/periods";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const months = monthsBack(3);
  const month = months.includes(sp.get("month") ?? "") ? sp.get("month")! : months[1];
  const { rows } = await allocationRows({ demo: sp.get("demo") === "1" });
  const al = allocate(rows, month);
  const lines = journal(al, config.clearingGlAccount);
  const header = ["posting_period", "company_code", "gl_account", "cost_centre", "description", "debit", "credit", "currency"];
  const data = lines.map((l) => [month, l.companyCode, l.glAccount, l.costCentre, l.description, l.debit.toFixed(2), l.credit.toFixed(2), "USD"]);
  if (sp.get("format") === "xlsx") {
    const buf = workbook([{
      name: `Journal ${month}`, title: `AWS chargeback journal ${month}`,
      columns: [{ header: "Posting period", width: 12 }, { header: "Company code", width: 13 }, { header: "GL account", width: 12 }, { header: "Cost centre", width: 16 },
        { header: "Description", width: 48 }, { header: "Debit", width: 14, format: "money" }, { header: "Credit", width: 14, format: "money" }, { header: "Currency", width: 9 }],
      rows: lines.map((l) => [month, l.companyCode, l.glAccount, l.costCentre, l.description, l.debit || null, l.credit || null, "USD"]),
    }]);
    return new Response(new Uint8Array(buf), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="aws-chargeback-${month}.xlsx"` } });
  }
  return csvResponse(`aws-chargeback-${month}`, header, data);
}
