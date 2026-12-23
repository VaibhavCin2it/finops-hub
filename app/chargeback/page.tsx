import Link from "next/link";
import { allocationRows } from "@/lib/detail";
import { allocate, journal } from "@/lib/allocation";
import { config } from "@/lib/config";
import { monthsBack } from "@/lib/periods";
import { Header, Card, Tile, Notice, usd, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Chargeback({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const months = monthsBack(3);
  const month = months.includes(sp.month ?? "") ? sp.month! : months[1];
  const { rows, status } = await allocationRows({ demo, force: sp.refresh === "1" });
  const al = allocate(rows, month);
  const lines = journal(al, config.clearingGlAccount);
  const debit = lines.reduce((t, l) => t + l.debit, 0);
  const credit = lines.reduce((t, l) => t + l.credit, 0);
  const svcByCc = new Map<string, Map<string, number>>();
  for (const r of rows.filter((x) => x.month === month && x.cc && x.charge !== "Tax" && x.charge !== "Credits")) {
    if (!svcByCc.has(r.cc)) svcByCc.set(r.cc, new Map());
    const m = svcByCc.get(r.cc)!;
    m.set(r.service, (m.get(r.service) ?? 0) + r.effective);
  }

  return (
    <>
      <Header title="Chargeback journal" sub="Cost centre → GL account lines for the ERP, balanced against the AWS invoice clearing account" path="/chargeback" demo={demo}>
        {months.map((m) => <Link key={m} className={`btn${m === month ? " primary" : ""}`} href={href("/chargeback", demo, { month: m })}>{m}</Link>)}
      </Header>
      <main>
        {!status.available && <Notice tone="warn" title="Chargeback needs the detailed bill export">{status.error}</Notice>}
        {month === months[2] && <Notice tone="info">This month is still open: AWS finalises the bill a few days after month end. Post the previous month.</Notice>}
        <div className="tiles">
          <Tile hero label={`Journal total ${month}`} value={usd(debit, 2)} sub="Debits = credits" />
          <Tile label="Cost centres charged" value={al.lines.filter((l) => l.total > 0.005).length} />
          <Tile label="Unallocated line" value={usd(al.unallocated, 2)} tone={al.unallocated > 0 ? "warn" : "good"} sub={`GL ${config.defaultGlAccount}, cost centre UNALLOCATED`} />
          <Tile label="Balanced" value={Math.abs(debit - credit) < 0.01 ? "Yes" : "No"} tone={Math.abs(debit - credit) < 0.01 ? "good" : "bad"} sub={`Clearing GL ${config.clearingGlAccount}`} />
        </div>
        <Card title="Journal lines" hint="Amounts are amortized cost in USD, tax and shared pools included." right={
          <div className="actions">
            <a className="btn primary" href={href("/api/chargeback", demo, { month, format: "csv" })}>⇩ CSV for ERP</a>
            <a className="btn" href={href("/api/chargeback", demo, { month, format: "xlsx" })}>⇩ Excel</a>
          </div>}>
          <div className="tablewrap"><table>
            <thead><tr><th>Company code</th><th>GL account</th><th>Cost centre</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}><td>{l.companyCode}</td><td className="mono">{l.glAccount}</td><td className="mono">{l.costCentre}</td><td>{l.description}</td>
                  <td className="num">{l.debit ? usd(l.debit, 2) : ""}</td><td className="num">{l.credit ? usd(l.credit, 2) : ""}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={4}>Totals</td><td className="num">{usd(debit, 2)}</td><td className="num">{usd(credit, 2)}</td></tr></tfoot>
          </table></div>
        </Card>
        <Card title="What each cost centre is charged for" hint="Direct (tagged) cost by service, before shared pools.">
          <div className="grid3">
            {[...svcByCc].slice(0, 9).map(([cc, m]) => (
              <div key={cc}>
                <b>{cc}</b> <span className="muted small">{config.costCentres[cc]?.name ?? ""}</span>
                <table><tbody>{[...m].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([s, v]) => <tr key={s}><td className="small">{s}</td><td className="num small">{usd(v)}</td></tr>)}</tbody></table>
              </div>
            ))}
          </div>
        </Card>
      </main>
    </>
  );
}
