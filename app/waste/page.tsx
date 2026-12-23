import { getSession } from "@/lib/auth";
import { wasteScan } from "@/lib/optimize";
import { actionsStatus, CONFIRM } from "@/lib/actions";
import { getCosts, accountName } from "@/lib/costs";
import { analyse } from "@/lib/analytics";
import { config } from "@/lib/config";
import { CompositionBar } from "../components/charts";
import { ActionForm } from "../components/action-form";
import { Header, Card, Tile, Notice, Errors, usd, pct, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

const LABEL: Record<string, string> = { deleteVolume: "Snapshot & delete", releaseAddress: "Release", deleteSnapshot: "Delete" };

export default async function Waste({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const [scan, costs] = await Promise.all([wasteScan({ demo, force: sp.refresh === "1" }), getCosts({ demo })]);
  const st = actionsStatus((await getSession())?.role);
  const a = analyse(costs);
  const total = scan.items.reduce((t, i) => t + i.monthly, 0);
  const byKind = new Map<string, { n: number; v: number }>();
  for (const i of scan.items) {
    const e = byKind.get(i.kind) ?? { n: 0, v: 0 };
    byKind.set(i.kind, { n: e.n + 1, v: e.v + i.monthly });
  }
  const monthlySpend = a.totals.forecast || a.totals.last;
  const wastePct = monthlySpend ? total / monthlySpend : null;

  return (
    <>
      <Header title="Waste scan" sub={`Unattached volumes, unused IPs, old snapshots, long-stopped instances and idle load balancers in ${scan.regions.length} region${scan.regions.length === 1 ? "" : "s"}`} path="/waste" demo={demo} updated={scan.scannedAt}>
        <a className="btn" href={href("/api/waste", demo)}>⇩ CSV</a>
      </Header>
      <main>
        <Errors errors={scan.errors} />
        <Notice tone={st.enabled ? "info" : "warn"} title={st.enabled ? "Actions are on" : "Actions are off (safe default)"}>
          {st.reason} Volumes are always snapshotted before they are deleted. Every action is logged in AWS CloudTrail and the app log.
        </Notice>
        <div className="tiles">
          <Tile hero label="Waste found / month" value={usd(total)} sub={`${scan.items.length} resources`} />
          <Tile label="Per year" value={usd(total * 12)} tone={total ? "bad" : "good"} />
          <Tile label="Waste % of spend" value={pct(wastePct, 1)} tone={wastePct != null && wastePct > config.kpiTargets.wastePct ? "bad" : "good"} sub={`Target < ${pct(config.kpiTargets.wastePct)}`} />
          <Tile label="Regions scanned" value={scan.regions.length} sub={scan.regions.slice(0, 4).join(", ") + (scan.regions.length > 4 ? "…" : "")} />
        </div>
        <Card title="Waste by type" hint="Estimates at us-east-1 list prices.">
          <CompositionBar parts={[...byKind].sort((x, y) => y[1].v - x[1].v).map(([k, v]) => ({ key: `${k} (${v.n})`, value: v.v }))} />
        </Card>
        <Card title="Resources" hint="Old snapshot = older than 90 days and not used by an AMI. Long-stopped = stopped over 14 days (its EBS volumes are still billed).">
          <div className="tablewrap"><table>
            <thead><tr><th>Type</th><th>Resource</th><th>Account · region</th><th>Detail</th><th className="num">Age</th><th className="num">Cost / mo</th><th>Action</th></tr></thead>
            <tbody>
              {scan.items.map((w) => (
                <tr key={w.account + w.region + w.resourceId}>
                  <td>{w.kind}</td>
                  <td>{w.name && <b>{w.name}</b>}<div className="mono muted">{w.resourceId}</div></td>
                  <td>{accountName(costs, w.account)}<div className="muted small">{w.region}</div></td>
                  <td className="small">{w.detail}</td>
                  <td className="num muted">{w.ageDays == null ? "-" : `${w.ageDays} d`}</td>
                  <td className="num bad-text">{usd(w.monthly, 2)}</td>
                  <td>{w.action ? <ActionForm kind={w.action} account={w.account} region={w.region} resourceId={w.resourceId} confirmWord={CONFIRM[w.action]} label={LABEL[w.action] ?? w.action} enabled={st.enabled} login={st.login} demo={demo} /> : <span className="muted small">Review in console</span>}</td>
                </tr>
              ))}
              {!scan.items.length && <tr><td colSpan={7} className="muted">No waste found. 🎉</td></tr>}
            </tbody>
          </table></div>
        </Card>
      </main>
    </>
  );
}
