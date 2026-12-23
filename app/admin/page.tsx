import Link from "next/link";
import { accountRegistry } from "@/lib/registry";
import { redirect } from "next/navigation";
import { getSession, can, loginEnabled } from "@/lib/auth";
import { accountHealth, type AccountHealth } from "@/lib/health";
import { Cmd, RegisterForm } from "../components/admin-tools";
import { Connection } from "../components/connection";
import { Header, Tile, Card, Notice, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

const REPO = "https://github.com/VaibhavCin2it/finops-hub";
const RAW = "https://raw.githubusercontent.com/VaibhavCin2it/finops-hub/main";

export default async function Admin({ searchParams }: PageProps) {
  const sp = await searchParams;
  if (loginEnabled() && !can.admin(await getSession())) redirect("/?denied=admin");
  const demo = sp.demo === "1";
  const reg = await accountRegistry({ demo, force: sp.refresh === "1" });
  const hub = reg.hub ?? "<hub account id>";
  const mgmt = reg.org.managementAccountId;
  const mgmtRow = reg.rows.find((r) => r.id === mgmt);
  const orgExport = reg.orgExport === "live" || (reg.orgExport === undefined && reg.sources.some((s) => s.scope === "organization"));
  const orgPending = reg.orgExport === "pending";
  // Accounts that already have FinOpsAthenaRole from their own billing stack: the StackSet must skip them.
  const withOwnRole = reg.rows.filter((r) => r.billing.via === "Own export" && r.id !== mgmt).map((r) => r.id);
  if (!withOwnRole.includes(hub) && hub !== mgmt && /^\d{12}$/.test(hub)) withOwnRole.push(hub);
  const missingRole = reg.rows.filter((r) => r.role.state !== "ok");
  const focus = sp.account ? reg.rows.find((r) => r.id === sp.account) : undefined;
  const reachable = demo ? [] : reg.rows.filter((r) => r.role.state === "ok");
  const health: (AccountHealth & { name: string })[] = await Promise.all(
    reachable.map(async (r) => ({ ...(await accountHealth(r.id, sp.refresh === "1")), name: r.name })),
  );
  const outdated = health.filter((h) => h.outdated);

  const billingCmd = (acct: string) => [
    `# CloudShell in account ${acct}, region us-east-1, as an administrator`,
    `curl -sO ${RAW}/infra/finops-billing-source.yaml`,
    `aws cloudformation deploy --region us-east-1 --stack-name finops-billing-source --template-file finops-billing-source.yaml \\`,
    `  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides HubAccountId=${hub}`,
  ].join("\n");

  const stackSetCmd = [
    `# CloudShell in the management account${mgmt ? ` ${mgmt}` : ""}, region us-east-1`,
    `curl -sO ${RAW}/infra/finops-member-role.yaml`,
    `aws cloudformation activate-organizations-access`,
    `aws cloudformation describe-stack-set --region us-east-1 --stack-set-name finops-hub-member-role >/dev/null 2>&1 || \\`,
    `aws cloudformation create-stack-set --region us-east-1 --stack-set-name finops-hub-member-role \\`,
    `  --template-body file://finops-member-role.yaml --capabilities CAPABILITY_NAMED_IAM \\`,
    `  --permission-model SERVICE_MANAGED --auto-deployment Enabled=true,RetainStacksOnAccountRemoval=false \\`,
    `  --parameters ParameterKey=HubAccountId,ParameterValue=${hub}`,
    `ROOT=$(aws organizations list-roots --query 'Roots[0].Id' --output text)`,
    `aws cloudformation create-stack-instances --region us-east-1 --stack-set-name finops-hub-member-role --regions us-east-1 \\`,
    withOwnRole.length
      ? `  --deployment-targets OrganizationalUnitIds=$ROOT,Accounts=${withOwnRole.join(",")},AccountFilterType=DIFFERENCE \\`
      : `  --deployment-targets OrganizationalUnitIds=$ROOT \\`,
    `  --operation-preferences MaxConcurrentPercentage=100,FailureTolerancePercentage=100`,
    `# Progress (about 3-5 minutes): every account should reach CURRENT`,
    `aws cloudformation list-stack-instances --region us-east-1 --stack-set-name finops-hub-member-role --query 'Summaries[].[Account,Status,StatusReason]' --output table`,
  ].join("\n");

  const accountCmd = (acct: string, name: string) => [
    `# AWS console: sign in to account ${acct} (${name}) as an administrator, open CloudShell (region us-east-1), paste:`,
    `curl -sO ${RAW}/infra/onboard-account.sh && bash onboard-account.sh ${acct}`,
  ].join("\n");

  const findMgmtCmd = [
    `# Any account in the organization: prints the management account ID and its email`,
    `aws organizations describe-organization --query 'Organization.[MasterAccountId,MasterAccountEmail]' --output text`,
  ].join("\n");

  const memberCmd = [
    `# CloudShell in one member account, as an administrator`,
    `curl -sO ${RAW}/infra/finops-member-role.yaml`,
    `aws cloudformation deploy --region us-east-1 --stack-name finops-hub-member-role --template-file finops-member-role.yaml \\`,
    `  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides HubAccountId=${hub}`,
  ].join("\n");

  return (
    <>
      <Header title="Accounts & onboarding" sub="Register AWS accounts and connect their cost data and scans. Read-only: this page changes nothing in AWS." path="/admin" demo={demo} updated={reg.data.fetchedAt}>
        <Link className="btn" href={href("/accounts", demo)}>View accounts</Link>
      </Header>
      <main>
        {focus && (
          <Notice tone="info" title={`${focus.name} (${focus.id})`}>
            {focus.billing.state === "ok" ? "Cost data is connected. " : "Cost data is not connected: use step 2 (whole organization) or the form below with “Cost + scans”. "}
            {focus.role.state === "ok" ? "Scans are connected." : "Scans need FinOpsAthenaRole in this account: step 3 (all accounts at once) or the form below with “Scans only”."}
          </Notice>
        )}
        <div className="tiles">
          <Tile hero label="Organization" value={reg.org.orgId ?? "Not detected"} sub={reg.org.describeError ?? (mgmt ? `Management account ${mgmtRow?.name ?? ""} ${mgmt}` : "")} />
          <Tile label="Organization cost export" value={orgExport ? "Connected" : orgPending ? "Set up" : "Not yet"} tone={orgExport || orgPending ? "good" : "warn"} sub={orgExport ? "Covers every member account" : orgPending ? "First data within 24 hours; then every account's costs appear" : "Step 2"} />
          <Tile label="Accounts listed from AWS" value={reg.org.accounts.length || "-"} sub={reg.org.listError ?? (reg.org.accounts.length ? "Names and emails come from AWS Organizations" : "")} />
          <Tile label="Accounts without scan role" value={missingRole.length} tone={missingRole.length ? "warn" : "good"} sub={missingRole.length ? "Step 3" : "All connected"} />
        </div>

        {mgmt && mgmtRow?.role.state === "ok" && missingRole.length > 0 && (
          <Notice tone="warn" title={`One step left: connect the other ${missingRole.length} account${missingRole.length > 1 ? "s" : ""} in one go`}>
            Sign in to the management account {mgmtRow.name} ({mgmt}), open CloudShell (us-east-1) and paste this. It puts the read-only scan role into every member account that does not have it yet, and into accounts added later. Their costs come from the organization export.
            <Cmd text={stackSetCmd} />
          </Notice>
        )}

        {outdated.map((h) => (
          <Notice key={h.accountId} tone="bad" title={`${h.name} (${h.accountId}) has an out-of-date FinOps stack: data is missing`}>
            The role exists but lacks today&apos;s read permissions (budgets, inventory, recommendations{h.accountId === hub ? ", organization" : ""}). Sign in to account {h.accountId}, open CloudShell (us-east-1) and run:
            <Cmd text={accountCmd(h.accountId, h.name)} />
          </Notice>
        ))}

        {health.length > 0 && (
          <Card title="Permissions check" hint="Live test of every data source for each connected account (refreshed every 15 minutes, or press ↻ Refresh).">
            <div className="tablewrap"><table>
              <thead><tr><th>Account</th>{health[0].items.filter((i) => i.key !== "org").map((i) => <th key={i.key}>{i.label}</th>)}</tr></thead>
              <tbody>
                {health.map((h) => (
                  <tr key={h.accountId}>
                    <td><b>{h.name}</b><div className="muted small mono">{h.accountId}</div></td>
                    {h.items.filter((i) => i.key !== "org").map((i) => (
                      <td key={i.key} title={[i.detail, i.fix].filter(Boolean).join("\n")}>
                        <span className={`pill ${i.state === "ok" ? "good" : i.state === "warn" ? "warn" : "bad"}`}>{i.state === "ok" ? "✓ OK" : i.state === "warn" ? "! Off" : "✗ Denied"}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table></div>
            {(() => {
              const issues = health.flatMap((h) => h.items.filter((i) => i.state !== "ok").map((i) => ({ ...i, acct: `${h.name} (${h.accountId})` })));
              return issues.length ? (
                <details className="small" open={issues.some((i) => i.state === "fail")}><summary>{issues.length} item{issues.length > 1 ? "s" : ""} to fix</summary>
                  <ul>{issues.map((i, n) => <li key={n}><b>{i.acct} · {i.label}:</b> <span className="muted">{i.detail}</span>{i.fix && <div>Fix: <code>{i.fix}</code></div>}</li>)}</ul>
                </details>
              ) : <p className="small">Every data source works in every connected account.</p>;
            })()}
          </Card>
        )}

        <Card title="Connect every account" hint={`Each step is one paste into AWS CloudShell; the app detects the result by itself, no config edit needed.`}>
          <Notice tone="warn" title={`HubAccountId is always ${hub}`}>
            It is the account that runs this app, and it stays the same in every account you connect. Never replace it with the ID of the account you are signed in to:
            that makes the account trust itself instead of the hub, and it stays “not connected”. Ran it with the wrong ID? Run the same command again in that account with HubAccountId={hub}; it fixes the role in place.
          </Notice>
          <ol className="steps">
            <li>
              <h3>Update the hub stack (this app&apos;s account) {reg.org.orgId && <span className="pill good">done</span>}</h3>
              <p className="small muted">Adds the permissions that let the hub find your organization and its management account.</p>
              <Cmd text={billingCmd(hub)} />
            </li>
            <li>
              <h3>Organization-wide cost data (management account) {orgExport && <span className="pill good">done</span>}{orgPending && <span className="pill">set up, data arriving</span>}</h3>
              <p className="small muted">
                The management account&apos;s bill export includes every member account, so one stack connects the cost data of all {reg.rows.length} accounts
                and lists their names and owner emails. {mgmt ? <>Your management account is <b>{mgmtRow?.name ?? mgmt}</b> ({mgmt}).</> : "Finish step 1 to see which account that is."} The first data arrives within 24 hours; until then the hub keeps using the existing exports.
              </p>
              <Cmd text={billingCmd(mgmt ?? "<management account id>")} />
            </li>
            <li>
              <h3>Scan role in every member account (management account only, one StackSet) {!missingRole.length && <span className="pill good">done</span>}</h3>
              <p className="small"><b>Only works signed in to the management account{mgmt ? ` (${mgmt})` : ""}.</b> From any other account AWS answers “You must be the management account or delegated admin”: use step 4 instead. Not sure which account it is? Run this in any account:</p>
              <Cmd text={findMgmtCmd} />
              <p className="small muted">Read-only role for waste, tags, rightsizing and scheduling, deployed to all current and future accounts. Accounts that already have the role from a bill-export stack are skipped{withOwnRole.length ? ` (${withOwnRole.join(", ")})` : ""}.</p>
              <Cmd text={stackSetCmd} />
            </li>
            <li>
              <h3>Connect accounts one by one (recommended)</h3>
              <p className="small muted">In the list below, open <b>Connect this account</b> next to an account and paste its two lines into that account&apos;s CloudShell. The script checks you are in the right account, uses the hub ID for you, clears failed leftovers, deploys, and confirms the role trusts the hub. Safe to run again. <a href={`${REPO}/blob/main/docs/ONBOARDING.md`}>Full guide</a>.</p>
              <Cmd text={accountCmd("<account id>", "account to connect")} />
              <details className="small"><summary>Scans only, without costs (advanced)</summary><p className="muted">Do not use in an account that already has the finops-billing-source stack: both create FinOpsAthenaRole.</p><Cmd text={memberCmd} /></details>
            </li>
          </ol>
        </Card>

        <Card title="Connection status" hint="Checked live every 30 minutes. Hover a badge for the reason.">
          <div className="tablewrap"><table>
            <thead><tr><th>Account</th><th>Owner email</th><th>Connection</th><th>In organization</th></tr></thead>
            <tbody>
              {reg.rows.map((r) => (
                <tr key={r.id} className={focus?.id === r.id ? "selected" : ""}>
                  <td><Link href={href("/accounts", demo, { id: r.id })}><b>{r.name}</b></Link>{r.isManagement && <> <span className="pill info">management</span></>}{r.isHub && <> <span className="pill">hub</span></>}<div className="muted small mono">{r.id}</div></td>
                  <td className="small">{r.email || <span className="muted">-</span>}</td>
                  <td>
                    <Connection r={r} />
                    <div className="muted small">{[...new Set([r.billing.state !== "ok" ? r.billing.note : "", r.role.state !== "ok" ? r.role.note : ""].filter(Boolean))].join(" · ")}</div>
                    {(r.billing.state !== "ok" || r.role.state !== "ok") && !demo && (
                      <details className="small" style={{ marginTop: 6 }}><summary>Connect this account</summary><Cmd text={accountCmd(r.id, r.name)} /></details>
                    )}
                  </td>
                  <td>{r.inOrg ? "Yes" : <span className="muted">Not listed</span>}{r.joined && <div className="muted small">joined {r.joined}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {!reg.fullEmails && <p className="small muted">Emails are partly hidden because the dashboard is public. Set FINOPS_DASHBOARD_PASSWORD in Amplify (or organization.showEmails in finops.config.json) to show them in full.</p>}
        </Card>

        <Card title="Register another account" hint="For an account outside the organization, or to give an account a display name, owner and budget.">
          <RegisterForm hub={hub} repo={REPO} rawBase={RAW} />
        </Card>
      </main>
    </>
  );
}
