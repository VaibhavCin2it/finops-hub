import Link from "next/link";
import { accountRegistry } from "@/lib/registry";
import { Cmd, RegisterForm } from "../components/admin-tools";
import { Connection } from "../components/connection";
import { Header, Tile, Card, Notice, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

const REPO = "https://github.com/VaibhavCin2it/finops-hub";
const RAW = "https://raw.githubusercontent.com/VaibhavCin2it/finops-hub/main";

export default async function Admin({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const reg = await accountRegistry({ demo, force: sp.refresh === "1" });
  const hub = reg.hub ?? "<hub account id>";
  const mgmt = reg.org.managementAccountId;
  const mgmtRow = reg.rows.find((r) => r.id === mgmt);
  const orgExport = reg.sources.some((s) => s.scope === "organization");
  // Accounts that already have FinOpsAthenaRole from their own billing stack: the StackSet must skip them.
  const withOwnRole = reg.rows.filter((r) => r.billing.via === "Own export" && r.id !== mgmt).map((r) => r.id);
  if (!withOwnRole.includes(hub) && hub !== mgmt && /^\d{12}$/.test(hub)) withOwnRole.push(hub);
  const missingRole = reg.rows.filter((r) => r.role.state !== "ok");
  const focus = sp.account ? reg.rows.find((r) => r.id === sp.account) : undefined;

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
  ].join("\n");

  const accountCmd = (acct: string, name: string) => [
    `# 1. Sign in to AWS account ${acct} (${name}) as an administrator, open CloudShell, region us-east-1`,
    `# 2. Check you are in the right account (must print ${acct}):`,
    `aws sts get-caller-identity --query Account --output text`,
    `# 3. Connect it: its own costs + scans. HubAccountId stays ${hub} (the hub), not ${acct}.`,
    `curl -sO ${RAW}/infra/finops-billing-source.yaml`,
    `aws cloudformation deploy --region us-east-1 --stack-name finops-billing-source --template-file finops-billing-source.yaml \\`,
    `  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides HubAccountId=${hub}`,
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
          <Tile label="Organization cost export" value={orgExport ? "Connected" : "Not yet"} tone={orgExport ? "good" : "warn"} sub={orgExport ? "Covers every member account" : "Step 2"} />
          <Tile label="Accounts listed from AWS" value={reg.org.accounts.length || "-"} sub={reg.org.listError ?? (reg.org.accounts.length ? "Names and emails come from AWS Organizations" : "")} />
          <Tile label="Accounts without scan role" value={missingRole.length} tone={missingRole.length ? "warn" : "good"} sub={missingRole.length ? "Step 3" : "All connected"} />
        </div>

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
              <h3>Organization-wide cost data (management account) {orgExport && <span className="pill good">done</span>}</h3>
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
              <h3>No access to the management account? Connect accounts one by one</h3>
              <p className="small muted">Open an account in the list below and copy its command: it adds that account&apos;s own bill export (its own costs) and the scan role. Run it once per account. Do not also run the scan-role-only stack in the same account: both create FinOpsAthenaRole, so the second one fails with “already exists”. Scans only, without costs:</p>
              <Cmd text={memberCmd} />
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
