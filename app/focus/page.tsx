import { allocationRows } from "@/lib/detail";
import { getCosts, accountName } from "@/lib/costs";
import { toFocus, FOCUS_VIEW_SQL } from "@/lib/focus";
import { config } from "@/lib/config";
import { Header, Card, Notice, usd, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Focus({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const [{ rows, status }, costs] = await Promise.all([allocationRows({ demo, force: sp.refresh === "1" }), getCosts({ demo })]);
  const focus = toFocus(rows, (id) => accountName(costs, id), config.allocationTag);
  const byCat = new Map<string, number>();
  for (const f of focus) byCat.set(f.ChargeCategory, (byCat.get(f.ChargeCategory) ?? 0) + f.BilledCost);

  return (
    <>
      <Header title="FOCUS data" sub="Your AWS bill in the FinOps Open Cost and Usage Specification (FOCUS 1.0) columns, so other clouds can join later" path="/focus" demo={demo}>
        <a className="btn primary" href={href("/api/focus", demo)}>⇩ FOCUS CSV (3 months)</a>
      </Header>
      <main>
        {!status.available && <Notice tone="warn" title="Needs the detailed bill export">{status.error}</Notice>}
        <div className="grid2">
          <Card title="Preview" hint="Aggregated by month, account, service, charge category, region and cost centre.">
            <div className="tablewrap"><table>
              <thead><tr><th>BillingPeriodStart</th><th>SubAccountName</th><th>ServiceName</th><th>ChargeCategory</th><th>RegionId</th><th className="num">BilledCost</th><th className="num">EffectiveCost</th></tr></thead>
              <tbody>
                {focus.slice(0, 25).map((f, i) => (
                  <tr key={i}><td className="mono">{f.BillingPeriodStart.slice(0, 10)}</td><td>{f.SubAccountName}</td><td>{f.ServiceName}</td><td>{f.ChargeCategory}</td><td className="mono">{f.RegionId || "-"}</td><td className="num">{usd(f.BilledCost, 2)}</td><td className="num">{usd(f.EffectiveCost, 2)}</td></tr>
                ))}
              </tbody>
            </table></div>
            <p className="small muted">{focus.length.toLocaleString("en-US")} rows in the download.</p>
          </Card>
          <Card title="Billed cost by ChargeCategory">
            <table><tbody>{[...byCat].sort((a, b) => b[1] - a[1]).map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{usd(v)}</td></tr>)}</tbody></table>
          </Card>
        </div>
        <Card title="Query FOCUS columns in Athena" hint="Run once in the Athena console (workgroup finops, us-east-1) to create a view analysts can query with FOCUS names.">
          <pre className="mono" style={{ whiteSpace: "pre-wrap", background: "var(--neutral-bg)", padding: 12, borderRadius: 8, margin: 0 }}>{FOCUS_VIEW_SQL}</pre>
          <p className="small muted">Example: <code>SELECT ServiceName, sum(EffectiveCost) FROM finops_cur.focus_v WHERE BillingPeriodStart = date &apos;2026-11-01&apos; GROUP BY 1 ORDER BY 2 DESC</code></p>
        </Card>
      </main>
    </>
  );
}
