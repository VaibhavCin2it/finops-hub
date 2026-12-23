import { eksRows } from "@/lib/detail";
import { monthsBack } from "@/lib/periods";
import { toSeries } from "@/lib/within";
import { StackedBars, CompositionBar } from "../components/charts";
import { Header, Card, Tile, Notice, usd, changeClass, signedPct, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Kubernetes({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const { rows, status } = await eksRows({ demo, force: sp.refresh === "1" });
  const months = monthsBack(3);
  const [, last, cur] = months;
  const { series } = toSeries(rows.map((r) => ({ period: r.month, key: r.cluster, cost: r.cost })), months, 8);
  const clusters = [...new Set(rows.map((r) => r.cluster))];
  const sum = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((t, r) => t + r.cost, 0);
  const table = clusters.map((c) => ({ c, cur: sum((r) => r.cluster === c && r.month === cur), last: sum((r) => r.cluster === c && r.month === last) })).sort((a, b) => b.cur - a.cur);
  const totalCur = table.reduce((t, x) => t + x.cur, 0);
  const bySvc = [...new Set(rows.map((r) => r.service))].map((s) => ({ key: s, value: sum((r) => r.service === s && r.month === cur) })).sort((a, b) => b.value - a.value);

  return (
    <>
      <Header title="Kubernetes (EKS) cost" sub="Cost per cluster: control plane plus the EC2 nodes, volumes and load balancers tagged with the cluster name" path="/kubernetes" demo={demo} />
      <main>
        {!status.available && <Notice tone="warn" title="Needs the detailed bill export">{status.error}</Notice>}
        <Notice tone="info" title="Cluster-level today, namespaces later">
          Nodes count toward a cluster through the <code>eks:cluster-name</code> tag (activate it as a cost allocation tag). Cost per namespace and pod needs EKS split cost allocation data turned on in the export, or OpenCost in the cluster.
        </Notice>
        <div className="tiles">
          <Tile hero label="EKS cost this month" value={usd(totalCur)} sub="Amortized, month to date" />
          <Tile label="Clusters" value={clusters.length} />
          <Tile label="Largest cluster" value={table[0]?.c ?? "-"} sub={table[0] ? usd(table[0].cur) : ""} />
        </div>
        <div className="grid2">
          <Card title="Cost by cluster, last 3 months">
            <StackedBars labels={months} series={series} height={260} w={680} />
          </Card>
          <Card title="This month by service" hint="What the clusters are made of.">
            <CompositionBar parts={bySvc} />
          </Card>
        </div>
        <Card title="Clusters">
          <table>
            <thead><tr><th>Cluster</th><th className="num">This month</th><th className="num">Last month</th><th className="num">Pace</th><th className="num">Share</th></tr></thead>
            <tbody>
              {table.map((x) => {
                const pace = x.last ? x.cur / (x.last * (new Date().getUTCDate() / 30)) - 1 : null;
                return <tr key={x.c}><td><b>{x.c}</b></td><td className="num">{usd(x.cur)}</td><td className="num muted">{usd(x.last)}</td><td className={`num ${changeClass(pace)}`}>{signedPct(pace)}</td><td className="num muted">{totalCur ? `${((x.cur / totalCur) * 100).toFixed(1)}%` : "-"}</td></tr>;
              })}
              {!table.length && <tr><td colSpan={5} className="muted">No EKS clusters found in the bill.</td></tr>}
            </tbody>
          </table>
        </Card>
      </main>
    </>
  );
}
