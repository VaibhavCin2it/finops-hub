import Link from "next/link";
import { allocationRows } from "@/lib/detail";
import { allocate } from "@/lib/allocation";
import { getCosts, accountName } from "@/lib/costs";
import { config } from "@/lib/config";
import { monthsBack, monthProgress } from "@/lib/periods";
import { CompositionBar, LineChart } from "../components/charts";
import { Header, Card, Tile, Notice, Status, UsageBar, usd, pct, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Allocation({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const force = sp.refresh === "1";
  const months = monthsBack(3);
  const month = months.includes(sp.month ?? "") ? sp.month! : months[2];
  const [{ rows, status }, costs] = await Promise.all([allocationRows({ demo, force }), getCosts({ demo })]);
  const al = allocate(rows, month);
  const trend = months.map((m) => allocate(rows, m));
  const target = config.kpiTargets.allocationCoverage;
  const pools = al.sharedPools.map((p) => p.name);
  const isCurrent = month === months[2];
  const prog = monthProgress();

  return (
    <>
      <Header title="Allocation & showback" sub={`Every dollar to an owner: tag "${config.allocationTag}", shared-cost pools and what is still untagged`} path="/allocation" demo={demo}>
        {months.map((m) => <Link key={m} className={`btn${m === month ? " primary" : ""}`} href={href("/allocation", demo, { month: m })}>{m}</Link>)}
      </Header>
      <main>
        {!status.available && <Notice tone="warn" title="Allocation needs the detailed bill export">{status.error}</Notice>}
        <div className="tiles">
          <Tile hero label={`Total ${isCurrent ? "month to date" : month}`} value={usd(al.total)} sub="Amortized (effective) cost" />
          <Tile label="Allocated by tag" value={usd(al.direct)} sub={pct(al.total ? al.direct / al.total : null) + " of spend"} />
          <Tile label="Shared pools split" value={usd(al.sharedPools.reduce((t, p) => t + p.amount, 0))} sub={`${al.sharedPools.length} pools`} />
          <Tile label="Unallocated (untagged)" value={usd(al.unallocated)} tone={al.unallocated > 0 ? "warn" : "good"} sub={`Tag ${config.allocationTag} missing`} />
          <Tile label="Allocation coverage" value={pct(al.coverage)} tone={al.coverage != null && al.coverage >= target ? "good" : "bad"} sub={`Target ≥ ${pct(target)}`} />
        </div>

        <div className="grid2">
          <Card title="Cost by cost centre" hint="Direct tagged cost plus each centre's share of the pools.">
            <CompositionBar parts={[...al.lines.map((l) => ({ key: `${l.cc} ${l.name !== l.cc ? l.name : ""}`.trim(), value: l.total })), { key: "Unallocated", value: al.unallocated }].slice(0, 9)} />
            <p className="small muted" style={{ marginTop: 10 }}>The grey segment is unallocated (untagged) spend.</p>
          </Card>
          <Card title="Allocation coverage by month" hint="Share of spend with an owner (tagged or split from a pool).">
            <LineChart labels={months} series={[{ key: "Coverage", values: trend.map((t) => t.coverage) }]} fmt={(n) => `${(n * 100).toFixed(0)}%`} target={{ value: target, label: `Target ${pct(target)}` }} height={220} w={560} />
          </Card>
        </div>

        <Card title="Showback by cost centre" hint="Set names, owners, GL accounts and budgets for cost centres in finops.config.json → costCentres.">
          <div className="tablewrap"><table>
            <thead><tr>
              <th>Cost centre</th><th>Owner</th><th className="num">Direct</th>{pools.map((p) => <th key={p} className="num">{p}</th>)}
              <th className="num">Total</th><th className="num">Share</th><th>Budget use{isCurrent ? " (forecast)" : ""}</th>
            </tr></thead>
            <tbody>
              {al.lines.map((l) => {
                const use = l.budget ? (isCurrent ? l.total / prog.fraction : l.total) / l.budget : null;
                return (
                  <tr key={l.cc}>
                    <td><b>{l.cc}</b>{l.name !== l.cc && <div className="muted small">{l.name}</div>}</td>
                    <td>{l.owner || <span className="muted">-</span>}</td>
                    <td className="num">{usd(l.direct)}</td>
                    {pools.map((p) => <td key={p} className="num muted">{usd(l.shared[p] ?? 0)}</td>)}
                    <td className="num"><b>{usd(l.total)}</b></td>
                    <td className="num muted">{pct(al.total ? l.total / al.total : null, 1)}</td>
                    <td style={{ minWidth: 140 }}>{use == null ? <span className="muted small">No budget</span> : <UsageBar value={use} tone={use > 1 ? "bad" : use > 0.9 ? "warn" : "good"} />}</td>
                  </tr>
                );
              })}
              <tr>
                <td><Status tone="warn">Unallocated</Status></td><td className="muted">-</td><td className="num">{usd(al.unallocated)}</td>
                {pools.map((p) => <td key={p} />)}<td className="num"><b>{usd(al.unallocated)}</b></td><td className="num muted">{pct(al.total ? al.unallocated / al.total : null, 1)}</td><td />
              </tr>
            </tbody>
            <tfoot><tr><td>Total</td><td /><td className="num">{usd(al.direct)}</td>{pools.map((p) => <td key={p} className="num">{usd(al.sharedPools.find((x) => x.name === p)?.amount ?? 0)}</td>)}<td className="num">{usd(al.total)}</td><td className="num">100%</td><td /></tr></tfoot>
          </table></div>
        </Card>

        <div className="grid3">
          <Card title="Shared-cost pools" hint="Split evenly, proportionally to direct cost, or by fixed %. Configure in allocation.sharedCosts.">
            <table><tbody>
              {al.sharedPools.map((p) => <tr key={p.name}><td>{p.name}</td><td><span className="pill">{p.method}</span></td><td className="num">{usd(p.amount)}</td></tr>)}
              {!al.sharedPools.length && <tr><td className="muted">No shared costs this month.</td></tr>}
            </tbody></table>
          </Card>
          <Card title="Untagged spend by service" hint="Where to tag first.">
            <table><tbody>
              {al.untaggedByService.slice(0, 8).map((x) => <tr key={x.key}><td>{x.key}</td><td className="num">{usd(x.cost)}</td></tr>)}
              {!al.untaggedByService.length && <tr><td className="muted">Everything is tagged. 🎉</td></tr>}
            </tbody></table>
          </Card>
          <Card title="Untagged spend by account">
            <table><tbody>
              {al.untaggedByAccount.slice(0, 8).map((x) => <tr key={x.key}><td>{accountName(costs, x.key)}</td><td className="num">{usd(x.cost)}</td></tr>)}
              {!al.untaggedByAccount.length && <tr><td className="muted">Everything is tagged.</td></tr>}
            </tbody></table>
          </Card>
        </div>
        <p className="muted small">Activate <code>{config.allocationTag}</code> as a cost allocation tag in Billing → Cost allocation tags, or it will not appear in the bill. Tax and credits are split proportionally.</p>
      </main>
    </>
  );
}
