import { tagScan } from "@/lib/governance";
import { getCosts, accountName } from "@/lib/costs";
import { config } from "@/lib/config";
import { within } from "@/lib/within";
import { Header, Card, Tile, Notice, Errors, UsageBar, Status, pct, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Tags({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const [scan, costs] = await Promise.all([within(tagScan({ demo, force: sp.refresh === "1" }), 25000), getCosts({ demo })]);
  if (!scan) {
    return (
      <>
        <Header title="Tag governance" path="/tags" demo={demo} />
        <main><Notice tone="info" title="Scanning resources in every region…">This takes up to a minute the first time. Refresh the page shortly.</Notice></main>
      </>
    );
  }
  const res = scan.resources;
  const compliant = res.filter((r) => !r.missing.length).length;
  const rate = res.length ? compliant / res.length : null;
  const target = config.kpiTargets.tagCompliance;
  const perTag = config.mandatoryTags.map((t) => ({ t, have: res.filter((r) => !r.missing.includes(t)).length }));
  const group = (key: (r: (typeof res)[number]) => string) => {
    const m = new Map<string, { n: number; ok: number }>();
    for (const r of res) { const k = key(r); const e = m.get(k) ?? { n: 0, ok: 0 }; m.set(k, { n: e.n + 1, ok: e.ok + (r.missing.length ? 0 : 1) }); }
    return [...m].sort((a, b) => b[1].n - a[1].n);
  };
  const bad = res.filter((r) => r.missing.length);

  return (
    <>
      <Header title="Tag governance" sub={`Every resource checked for the ${config.mandatoryTags.length} mandatory tags: ${config.mandatoryTags.join(", ")}`} path="/tags" demo={demo}>
        <a className="btn" href={href("/api/tags", demo)}>⇩ Non-compliant CSV</a>
      </Header>
      <main>
        <Errors errors={scan.errors} />
        {scan.truncated && <Notice tone="warn">Some regions have more than 3,000 tagged resources; only the first 3,000 were checked.</Notice>}
        <div className="tiles">
          <Tile hero label="Tag compliance" value={pct(rate)} sub={`${compliant} of ${res.length} resources have all tags`} />
          <Tile label="Target" value={pct(target)} tone={rate != null && rate >= target ? "good" : "bad"} sub={rate != null && rate >= target ? "Met" : "Not met"} />
          <Tile label="Non-compliant resources" value={bad.length} tone={bad.length ? "warn" : "good"} />
          <Tile label="Regions scanned" value={scan.regions.length} sub={scan.regions.slice(0, 4).join(", ")} />
        </div>
        <div className="grid2e">
          <Card title="Compliance per tag">
            <table><tbody>
              {perTag.map(({ t, have }) => (
                <tr key={t}><td style={{ width: 140 }}><b>{t}</b></td><td><UsageBar value={res.length ? have / res.length : null} tone={res.length && have / res.length >= target ? "good" : "warn"} /></td><td className="num muted small">{res.length - have} missing</td></tr>
              ))}
            </tbody></table>
          </Card>
          <Card title="Policy-as-code" hint="Generated from mandatoryTags and costCentres in finops.config.json.">
            <table><tbody>
              <tr><td><b>Tag policy</b><div className="muted small">AWS Organizations: standard keys and allowed values, enforced on EC2.</div></td><td><a className="btn" href="/api/policies?kind=tag-policy">⇩ JSON</a></td></tr>
              <tr><td><b>Service control policy</b><div className="muted small">Blocks launching instances and volumes without the tags.</div></td><td><a className="btn" href="/api/policies?kind=scp">⇩ JSON</a></td></tr>
              <tr><td><b>Cloud Custodian rules</b><div className="muted small">Finds and marks untagged EC2, EBS, RDS and S3.</div></td><td><a className="btn" href="/api/policies?kind=custodian">⇩ YAML</a></td></tr>
            </tbody></table>
            <p className="small muted">Test the SCP on a sandbox OU first: it stops untagged launches immediately.</p>
          </Card>
        </div>
        <div className="grid2e">
          <Card title="By account">
            <table><thead><tr><th>Account</th><th className="num">Resources</th><th>Compliant</th></tr></thead><tbody>
              {group((r) => r.account).map(([k, v]) => <tr key={k}><td>{accountName(costs, k)}</td><td className="num">{v.n}</td><td style={{ minWidth: 160 }}><UsageBar value={v.ok / v.n} tone={v.ok / v.n >= target ? "good" : "warn"} /></td></tr>)}
            </tbody></table>
          </Card>
          <Card title="By resource type">
            <table><thead><tr><th>Type</th><th className="num">Resources</th><th>Compliant</th></tr></thead><tbody>
              {group((r) => r.type).slice(0, 12).map(([k, v]) => <tr key={k}><td className="mono">{k}</td><td className="num">{v.n}</td><td style={{ minWidth: 160 }}><UsageBar value={v.ok / v.n} tone={v.ok / v.n >= target ? "good" : "warn"} /></td></tr>)}
            </tbody></table>
          </Card>
        </div>
        <Card title="Non-compliant resources" hint="The Tagging API lists resources that have, or once had, a tag; all EC2 instances and volumes are added from EC2 directly.">
          <div className="tablewrap"><table>
            <thead><tr><th>Resource</th><th>Type</th><th>Account · region</th><th>Missing</th></tr></thead>
            <tbody>
              {bad.slice(0, 100).map((r) => (
                <tr key={r.arn}><td className="mono" style={{ maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis" }}>{r.arn.split(":").slice(5).join(":") || r.arn}</td><td className="mono">{r.type}</td><td>{accountName(costs, r.account)}<div className="muted small">{r.region}</div></td>
                  <td>{r.missing.map((m) => <span key={m} style={{ marginRight: 4 }}><Status tone="warn">{m}</Status></span>)}</td></tr>
              ))}
              {!bad.length && <tr><td colSpan={4} className="muted">Every resource has every mandatory tag. 🎉</td></tr>}
            </tbody>
          </table></div>
          {bad.length > 100 && <p className="muted small">Showing 100 of {bad.length}. Download the CSV for all.</p>}
        </Card>
        <p className="muted small">Spend-weighted view: Allocation shows the share of cost carrying <code>{config.allocationTag}</code>. Tags count in the bill only after you activate them as cost allocation tags in Billing.</p>
      </main>
    </>
  );
}
