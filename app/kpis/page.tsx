import Link from "next/link";
import { scorecard } from "@/lib/kpi";
import { Sparkline } from "../components/charts";
import { Header, Card, Tile, Status, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

const LINK: Record<string, string> = { allocation: "/allocation", tags: "/tags", forecast: "/budgets", coverage: "/commitments", utilisation: "/commitments", esr: "/commitments", waste: "/waste", anomalies: "/anomalies" };

export default async function Kpis({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const { kpis } = await scorecard({ demo, force: sp.refresh === "1" });
  const met = kpis.filter((k) => k.met === true).length;
  const known = kpis.filter((k) => k.met !== null).length;

  return (
    <>
      <Header title="KPI scorecard" sub="The FinOps practice against its targets. Change targets in finops.config.json → kpiTargets." path="/kpis" demo={demo} />
      <main>
        <div className="tiles">
          <Tile hero label="KPIs on target" value={`${met} of ${known}`} sub={`${kpis.length - known} without data yet`} />
          <Tile label="Off target" value={known - met} tone={known - met ? "bad" : "good"} />
        </div>
        <Card>
          <div className="kpi-row" style={{ paddingTop: 0 }}>
            <span className="muted small"><b>KPI</b></span><span className="muted small"><b>Now</b></span><span className="muted small"><b>Target</b></span><span className="muted small"><b>Trend</b></span><span className="muted small"><b>Status</b></span>
          </div>
          {kpis.map((k) => (
            <div className="kpi-row" key={k.key}>
              <div><Link href={href(LINK[k.key] ?? "/", demo)}><b>{k.name}</b></Link><div className="muted small">{k.description}</div></div>
              <div className="big">{k.display}</div>
              <div className="muted">{k.target}</div>
              <div>{k.trend.filter((v) => v != null).length > 1 ? <Sparkline values={k.trend.map((v) => v ?? 0)} /> : <span className="muted small">-</span>}</div>
              <div>{k.met === null ? <Status tone="neutral">{k.note ?? "No data"}</Status> : k.met ? <Status tone="good">On target</Status> : <Status tone="bad">Off target</Status>}</div>
            </div>
          ))}
        </Card>
        <p className="muted small">Review monthly with finance and engineering leads. Each KPI links to the page that explains it.</p>
      </main>
    </>
  );
}
