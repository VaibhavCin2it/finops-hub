import { getSession } from "@/lib/auth";
import { monthsBack } from "@/lib/periods";
import { actionsStatus } from "@/lib/actions";
import { Header, Card, Status, href, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Reports({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const months = monthsBack(3);
  const act = actionsStatus((await getSession())?.role);

  const downloads: [string, string, string][] = [
    ["Monthly FinOps pack (Excel)", "Summary, KPIs, accounts, services, showback, chargeback journal, budgets, recommendations, waste, commitments and anomalies.", href("/api/excel", demo, { month: months[1] })],
    ["Chargeback journal (CSV for the ERP)", `Cost centre → GL lines for ${months[1]}, balanced.`, href("/api/chargeback", demo, { month: months[1], format: "csv" })],
    ["Cost data (CSV)", "Every month × account × service × charge type.", href("/api/export", demo)],
    ["FOCUS 1.0 data (CSV)", "Last 3 months in FOCUS columns.", href("/api/focus", demo)],
    ["Recommendations (CSV)", "Cost Optimization Hub list.", href("/api/recommendations", demo)],
    ["Waste (CSV)", "Idle resources with monthly cost.", href("/api/waste", demo)],
    ["Untagged resources (CSV)", "Resources missing mandatory tags.", href("/api/tags", demo)],
    ["Summary (JSON)", "Machine-readable numbers for any automation.", href("/api/summary", demo)],
  ];

  return (
    <>
      <Header title="Reports & alerts" sub="Downloads for finance, and where alerts are sent" path="/reports" demo={demo} />
      <main>
        <Card title="Downloads">
          <table><tbody>
            {downloads.map(([t, d, url]) => <tr key={t}><td><b>{t}</b><div className="muted small">{d}</div></td><td style={{ width: 120 }}><a className="btn" href={url}>⇩ Download</a></td></tr>)}
          </tbody></table>
          <p className="small muted">Earlier packs: {months.map((m) => <a key={m} href={href("/api/excel", demo, { month: m })} style={{ marginRight: 10 }}>{m}</a>)}</p>
        </Card>

        <Card title="Alerts" hint="All free. Set them up once; they run without this page being open.">
          <div className="tablewrap"><table>
            <thead><tr><th>Channel</th><th>What it sends</th><th>How to turn it on</th></tr></thead>
            <tbody>
              <tr><td><b>GitHub issues</b></td><td>Daily cost report issue; budget alert issues that @mention owners and close when back on track.</td><td>On already: workflow <code>FinOps daily report</code> (05:17 UTC).</td></tr>
              <tr><td><b>Slack</b></td><td>Daily digest: spend, forecast, anomalies, budgets at risk, savings.</td><td>Incoming webhook URL → repository secret <code>FINOPS_SLACK_WEBHOOK_URL</code>.</td></tr>
              <tr><td><b>Microsoft Teams</b></td><td>The same digest.</td><td>Workflows webhook URL → secret <code>FINOPS_TEAMS_WEBHOOK_URL</code>.</td></tr>
              <tr><td><b>Any webhook / ITSM</b></td><td>The digest as JSON (ServiceNow, Jira, PagerDuty via their inbound webhooks).</td><td>Secret <code>FINOPS_WEBHOOK_URL</code>.</td></tr>
              <tr><td><b>Email (AWS)</b></td><td>AWS Cost Anomaly Detection (ML) alerts, daily.</td><td>Update the CloudFormation stack with <code>AlertEmail</code> = your address, confirm the email.</td></tr>
              <tr><td><b>SNS / email (AWS Budgets)</b></td><td>Budget thresholds (e.g. 80% forecast).</td><td>Billing console → Budgets → alerts; they also show on the Budgets page.</td></tr>
            </tbody>
          </table></div>
        </Card>

        <Card title="Scheduled jobs" hint="GitHub Actions in your repository; nothing runs on a server you have to keep up.">
          <table><tbody>
            <tr><td><b>FinOps daily report</b></td><td>05:17 UTC daily</td><td>Report issue, budget alerts, Slack / Teams / webhook digest.</td></tr>
            <tr><td><b>Non-prod schedule</b></td><td>Weekdays 07:00 / 19:00 SAST</td><td>Starts / stops instances tagged <code>Schedule = office-hours</code>. {act.enabled ? <Status tone="good">Actions on</Status> : <Status tone="neutral">Needs actions on</Status>}</td></tr>
            <tr><td><b>Monthly chargeback</b></td><td>3rd of each month</td><td>Saves the previous month&apos;s journal CSV and Excel pack as workflow artifacts and opens an issue for finance with the link.</td></tr>
            <tr><td><b>Build check</b></td><td>Every pull request</td><td>Type check and the exact Amplify build.</td></tr>
          </tbody></table>
        </Card>
      </main>
    </>
  );
}
