import { getCosts } from "@/lib/costs";
import { config, type UnitMetric } from "@/lib/config";
import { monthsBack } from "@/lib/periods";
import { LineChart } from "../components/charts";
import { Header, Card, Tile, Notice, usd, signedPct, changeClass, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

const DEMO_METRICS: UnitMetric[] = [
  { name: "Orders", unit: "order", volumes: {} },
  { name: "Active customers", unit: "customer", accounts: ["100000000001", "100000000002"], volumes: {} },
];

export default async function UnitEconomics({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const data = await getCosts({ demo, force: sp.refresh === "1" });
  const months = monthsBack(7).slice(0, 6); // complete months + this one excluded below
  const full = monthsBack(7).slice(0, 6);
  let metrics = demo ? DEMO_METRICS : config.unitMetrics;
  if (demo) {
    metrics = metrics.map((m, k) => ({ ...m, volumes: Object.fromEntries(full.map((mo, i) => [mo, Math.round((k ? 3200 : 118000) * (1 + i * (k ? 0.05 : 0.08)))])) }));
  }
  const costFor = (m: UnitMetric, month: string) =>
    data.monthly.filter((r) => r.month === month && (!m.accounts?.length || m.accounts.includes(r.account)) && (!m.services?.length || m.services.includes(r.service)) && r.type !== "Tax")
      .reduce((t, r) => t + r.cost, 0);
  const rows = metrics.map((m) => ({
    m,
    points: full.map((month) => {
      const cost = costFor(m, month);
      const vol = m.volumes[month] ?? null;
      return { month, cost, vol, unit: vol ? cost / vol : null };
    }),
  }));
  const hasVolumes = rows.some((r) => r.points.some((p) => p.vol));

  return (
    <>
      <Header title="Unit economics" sub="Cloud cost per business unit (order, customer, transaction) so growth and efficiency are told apart" path="/unit-economics" demo={demo} />
      <main>
        {!hasVolumes && (
          <Notice tone="info" title="Add your business volumes">
            In <code>finops.config.json</code> → <code>unitMetrics</code>, give each metric a name, its unit, optional <code>accounts</code> / <code>services</code> to scope the cost, and monthly volumes, for example
            <pre className="mono" style={{ margin: "8px 0 0" }}>{`{ "name": "Orders", "unit": "order", "accounts": [], "services": [], "volumes": { "${full[4]}": 118000, "${full[5]}": 127500 } }`}</pre>
            <a href="?demo=1">See the demo</a> for what it looks like.
          </Notice>
        )}
        {rows.map(({ m, points }) => {
          const withVol = points.filter((p) => p.unit != null);
          const last = withVol[withVol.length - 1];
          const prev = withVol[withVol.length - 2];
          const ch = last && prev && prev.unit ? last.unit! / prev.unit - 1 : null;
          return (
            <Card key={m.name} title={`Cost per ${m.unit}`} hint={`${m.name}; cost scope: ${m.accounts?.length ? `${m.accounts.length} account(s)` : "all accounts"}, ${m.services?.length ? m.services.join(", ") : "all services"} (tax excluded).`}>
              <div className="tiles">
                <Tile hero label={`Cost per ${m.unit}${last ? `, ${last.month}` : ""}`} value={last ? `$${last.unit!.toFixed(last.unit! < 1 ? 4 : 2)}` : "-"} sub={<span className={changeClass(ch)}>{signedPct(ch)} vs previous month</span>} />
                <Tile label="Volume" value={last?.vol?.toLocaleString("en-US") ?? "-"} sub={`${m.unit}s`} />
                <Tile label="Cloud cost" value={usd(last?.cost)} />
              </div>
              <div className="grid2e">
                <LineChart labels={points.map((p) => p.month)} series={[{ key: `Cost per ${m.unit}`, values: points.map((p) => p.unit) }]} fmt={(n) => `$${n.toFixed(n < 1 ? 3 : 2)}`} height={240} w={560} />
                <table>
                  <thead><tr><th>Month</th><th className="num">Cost</th><th className="num">Volume</th><th className="num">Per {m.unit}</th></tr></thead>
                  <tbody>{points.map((p) => <tr key={p.month}><td>{p.month}</td><td className="num">{usd(p.cost)}</td><td className="num">{p.vol?.toLocaleString("en-US") ?? "-"}</td><td className="num">{p.unit == null ? "-" : `$${p.unit.toFixed(p.unit < 1 ? 4 : 2)}`}</td></tr>)}</tbody>
                </table>
              </div>
            </Card>
          );
        })}
        <p className="muted small">Complete months only ({months[0]} to {months[5]}). Cost rising slower than volume means the platform is getting more efficient.</p>
      </main>
    </>
  );
}
