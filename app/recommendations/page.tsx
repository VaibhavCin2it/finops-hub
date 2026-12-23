import Link from "next/link";
import { hubRecommendations, ec2Rightsizing } from "@/lib/optimize";
import { ACTION_LABEL } from "@/lib/labels";
import { getCosts, accountName } from "@/lib/costs";
import { CompositionBar } from "../components/charts";
import { Header, Card, Tile, Notice, Status, Errors, usd, href, type PageProps, type Tone } from "../components/ui";

export const dynamic = "force-dynamic";

const effortTone = (e: string): Tone => (/very ?low|low/i.test(e) ? "good" : /medium/i.test(e) ? "warn" : "serious");

export default async function Recommendations({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const force = sp.refresh === "1";
  const [coh, co, costs] = await Promise.all([hubRecommendations({ demo, force }), ec2Rightsizing({ demo, force }), getCosts({ demo })]);
  const filter = sp.action;
  const recs = filter ? coh.recs.filter((r) => r.action === filter) : coh.recs;
  const total = coh.recs.reduce((t, r) => t + Math.max(0, r.savings), 0);
  const byAction = new Map<string, number>();
  for (const r of coh.recs) byAction.set(r.action, (byAction.get(r.action) ?? 0) + Math.max(0, r.savings));
  const quick = coh.recs.filter((r) => /low/i.test(r.effort) && !r.restart).reduce((t, r) => t + r.savings, 0);
  const commit = coh.recs.filter((r) => r.action.startsWith("Purchase")).reduce((t, r) => t + r.savings, 0);

  return (
    <>
      <Header title="Recommendations" sub="AWS Cost Optimization Hub (rightsizing, idle, Graviton, Savings Plans, RIs) and Compute Optimizer, in one list" path="/recommendations" demo={demo}>
        <a className="btn" href={href("/api/recommendations", demo)}>⇩ CSV</a>
      </Header>
      <main>
        {!coh.enrolled && (
          <Notice tone="warn" title="Turn on Cost Optimization Hub (free)">
            Billing and Cost Management console → Cost Optimization Hub → <b>Enable</b> (include member accounts if this is the management account). Also opt in to Compute Optimizer. Recommendations appear within 24 hours.
          </Notice>
        )}
        {!!co.notOptedIn?.length && (
          <Notice tone="warn" title={`Compute Optimizer is off in ${co.notOptedIn.length} account${co.notOptedIn.length > 1 ? "s" : ""}: ${co.notOptedIn.map((a) => accountName(costs, a)).join(", ")}`}>
            It is free. In each account&apos;s CloudShell run <code>aws compute-optimizer update-enrollment-status --status Active --region us-east-1</code> (or rerun the onboarding script). EC2 rightsizing findings appear within about 12 hours.
          </Notice>
        )}
        <Errors errors={[...coh.errors, ...co.errors].filter((e) => coh.enrolled || !/Optimization Hub/.test(e.what))} />
        <div className="tiles">
          <Tile hero label="Estimated savings / month" value={usd(total)} sub={`${coh.recs.length} recommendations`} />
          <Tile label="Per year" value={usd(total * 12)} tone="good" />
          <Tile label="Quick wins" value={usd(quick)} sub="Low effort, no restart" />
          <Tile label="From commitments" value={usd(commit)} sub="Savings Plans and RIs" />
        </div>
        <Card title="Savings by type of action" hint="Click a type to filter the list.">
          <CompositionBar parts={[...byAction].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: ACTION_LABEL[k] ?? k, value: v }))} />
          <div className="actions" style={{ marginTop: 12 }}>
            <Link className={`btn${!filter ? " primary" : ""}`} href={href("/recommendations", demo)}>All</Link>
            {[...byAction.keys()].map((k) => <Link key={k} className={`btn${filter === k ? " primary" : ""}`} href={href("/recommendations", demo, { action: k })}>{ACTION_LABEL[k] ?? k}</Link>)}
          </div>
        </Card>
        <Card title="Recommendations" hint="Estimated savings are AWS's, after any discounts you already get. Apply them in the console or your infrastructure code.">
          <div className="tablewrap"><table>
            <thead><tr><th>Action</th><th>Resource</th><th>Account · region</th><th>Now</th><th>Recommended</th><th className="num">Cost / mo</th><th className="num">Savings / mo</th><th>Effort</th></tr></thead>
            <tbody>
              {recs.slice(0, 100).map((r) => (
                <tr key={r.id}>
                  <td><b>{ACTION_LABEL[r.action] ?? r.action}</b><div className="muted small">{r.resourceType}</div></td>
                  <td className="mono">{r.resourceId}</td>
                  <td>{accountName(costs, r.account)}<div className="muted small">{r.region}</div></td>
                  <td className="small">{r.current}</td><td className="small">{r.recommended}</td>
                  <td className="num muted">{usd(r.cost)}</td><td className="num good-text">{usd(r.savings)}</td>
                  <td><Status tone={effortTone(r.effort)}>{r.effort || "-"}</Status>{r.restart && <div className="muted small">restart</div>}</td>
                </tr>
              ))}
              {!recs.length && <tr><td colSpan={8} className="muted">No recommendations{coh.enrolled ? ": nothing to optimise right now." : " yet."}</td></tr>}
            </tbody>
          </table></div>
        </Card>
        <Card title="EC2 rightsizing detail (Compute Optimizer)" hint="Findings use 14 days of CloudWatch metrics. Under-provisioned instances may need to grow.">
          <div className="tablewrap"><table>
            <thead><tr><th>Instance</th><th>Account · region</th><th>Finding</th><th>Current</th><th>Recommended</th><th className="num">Max CPU</th><th className="num">Savings / mo</th></tr></thead>
            <tbody>
              {co.items.slice(0, 60).map((x) => (
                <tr key={x.account + x.instanceId}>
                  <td>{x.name || x.instanceId}<div className="mono muted">{x.instanceId}</div></td>
                  <td>{accountName(costs, x.account)}<div className="muted small">{x.region}</div></td>
                  <td><Status tone={x.finding === "Overprovisioned" ? "warn" : x.finding === "Underprovisioned" ? "serious" : "good"}>{x.finding}</Status></td>
                  <td className="mono">{x.current}</td><td className="mono">{x.recommended}</td>
                  <td className="num">{x.cpuMax == null ? "-" : `${x.cpuMax.toFixed(0)}%`}</td>
                  <td className={`num ${x.savings > 0 ? "good-text" : "muted"}`}>{usd(x.savings)}</td>
                </tr>
              ))}
              {!co.items.length && <tr><td colSpan={7} className="muted">No Compute Optimizer findings (opt in to Compute Optimizer to get them).</td></tr>}
            </tbody>
          </table></div>
        </Card>
      </main>
    </>
  );
}
