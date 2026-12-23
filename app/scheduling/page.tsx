import { getSession } from "@/lib/auth";
import { nonProdInstances } from "@/lib/optimize";
import { actionsStatus } from "@/lib/actions";
import { getCosts, accountName } from "@/lib/costs";
import { config } from "@/lib/config";
import { ActionForm } from "../components/action-form";
import { Header, Card, Tile, Notice, Status, Errors, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Scheduling({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const [np, costs] = await Promise.all([nonProdInstances({ demo, force: sp.refresh === "1" }), getCosts({ demo })]);
  const st = actionsStatus((await getSession())?.role);
  const running = np.items.filter((i) => i.state === "running");
  const sched = np.items.filter((i) => i.scheduled);
  // Office hours = 12 h on 5 weekdays = 60 of 168 hours; stopping the rest saves ~64% of instance-hours.
  const saving = 1 - 60 / 168;

  return (
    <>
      <Header title="Non-production scheduling" sub={`Stop ${config.environmentTag} = ${config.nonProdValues.slice(0, 4).join(" / ")} instances outside office hours`} path="/scheduling" demo={demo} />
      <main>
        <Errors errors={np.errors} />
        <Notice tone={st.enabled ? "info" : "warn"} title={st.enabled ? "Actions are on" : "Actions are off (safe default)"}>{st.reason}</Notice>
        <Notice tone="info" title="How the schedule works">
          Tag an instance <code>{config.scheduleTag} = {config.scheduleValue}</code>. The GitHub workflow <b>Non-prod schedule</b> stops these instances at 19:00 and starts them at 07:00 on weekdays (Johannesburg time; edit the cron to change).
          Turn it on with the repository variable <code>FINOPS_SCHEDULE_ENABLED = true</code> and the secret <code>FINOPS_ACTIONS_PASSWORD</code>. Only instances tagged with a non-production environment can be stopped, and IAM enforces the same rule.
        </Notice>
        <div className="tiles">
          <Tile hero label="Non-production instances" value={np.items.length} sub={`${running.length} running now`} />
          <Tile label="On the office-hours schedule" value={sched.length} sub={`${np.items.length - sched.length} not scheduled`} />
          <Tile label="Typical saving when scheduled" value={`${Math.round(saving * 100)}%`} tone="good" sub="Of instance-hours (12 h × 5 days)" />
        </div>
        <Card title="Instances">
          <div className="tablewrap"><table>
            <thead><tr><th>Instance</th><th>Account · region</th><th>Type</th><th>Environment</th><th>State</th><th>Schedule</th><th>Run now</th></tr></thead>
            <tbody>
              {np.items.map((i) => (
                <tr key={i.account + i.instanceId}>
                  <td><b>{i.name || "-"}</b><div className="mono muted">{i.instanceId}</div></td>
                  <td>{accountName(costs, i.account)}<div className="muted small">{i.region}</div></td>
                  <td className="mono">{i.type}</td><td>{i.env}</td>
                  <td><Status tone={i.state === "running" ? "good" : "neutral"}>{i.state}</Status></td>
                  <td>{i.scheduled ? <Status tone="info">office hours</Status> : <span className="muted small">Not tagged</span>}</td>
                  <td>{i.state === "running"
                    ? <ActionForm kind="stopInstance" account={i.account} region={i.region} resourceId={i.instanceId} confirmWord="STOP" label="Stop" enabled={st.enabled} login={st.login} demo={demo} />
                    : <ActionForm kind="startInstance" account={i.account} region={i.region} resourceId={i.instanceId} confirmWord="START" label="Start" enabled={st.enabled} login={st.login} demo={demo} />}</td>
                </tr>
              ))}
              {!np.items.length && <tr><td colSpan={7} className="muted">No instances tagged {config.environmentTag} with a non-production value.</td></tr>}
            </tbody>
          </table></div>
        </Card>
      </main>
    </>
  );
}
