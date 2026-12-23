// FinOps Hub -> GitHub: daily cost report issue + budget alert issues.
// Runs inside actions/github-script (Node 20+, global fetch). No AWS credentials needed:
// it reads the dashboard's /api/summary endpoint.

const REPORT_LABEL = "finops-report";
const ALERT_LABEL = "finops-budget-alert";
const REPORT_TITLE = "FinOps daily cost report";

const money = (n) => (n == null ? "-" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }));
const pct = (n) => (n == null ? "-" : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`);
const ICON = { "Over budget": "🔴", "At risk": "🟠", "On track": "🟢", "No budget": "⚪" };

async function ensureLabel(github, repo, name, color, description) {
  try {
    await github.rest.issues.getLabel({ ...repo, name });
  } catch (e) {
    if (e.status !== 404) throw e;
    await github.rest.issues.createLabel({ ...repo, name, color, description });
  }
}

function reportMarkdown(s) {
  const t = s.totals;
  const lines = [];
  lines.push(`## FinOps daily report: ${s.generatedAt.slice(0, 10)}${s.demo ? " (demo data)" : ""}`);
  lines.push("");
  lines.push(`Day ${s.dayOfMonth} of ${s.daysInMonth} · [Open dashboard](${s.dashboardUrl})`);
  lines.push("");
  lines.push("| Month to date | Forecast month end | Last month | Change vs last month | Budget |");
  lines.push("| ---: | ---: | ---: | ---: | ---: |");
  lines.push(`| ${money(t.monthToDate)} | ${money(t.forecast)} | ${money(t.lastMonth)} | ${pct(t.changeVsLastMonth)} | ${t.budget ? money(t.budget) : "-"} |`);
  lines.push("");
  const failed = s.sources.filter((x) => !x.ok);
  if (failed.length) {
    lines.push("> [!WARNING]");
    for (const f of failed) lines.push(`> Billing source ${f.name} (${f.accountId}) could not be read: ${f.error}`);
    lines.push("");
  }
  lines.push("### Accounts");
  lines.push("| Account | Status | Month to date | Forecast | Budget | Used |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: |");
  for (const a of s.accounts) {
    lines.push(`| ${a.name} (${a.id}) | ${ICON[a.status] ?? ""} ${a.status} | ${money(a.monthToDate)} | ${money(a.forecast)} | ${a.budget ? money(a.budget) : "-"} | ${a.budgetUsedPct == null ? "-" : a.budgetUsedPct.toFixed(0) + "%"} |`);
  }
  if (!s.accounts.length) lines.push("| No cost data yet | | | | | |");
  lines.push("");
  if (s.topServices.length) {
    lines.push("### Top services this month");
    lines.push("| Service | Cost |");
    lines.push("| --- | ---: |");
    for (const x of s.topServices.slice(0, 5)) lines.push(`| ${x.service} | ${money(x.cost)} |`);
    lines.push("");
  }
  const recent = s.spikes.filter((x) => Date.parse(x.day) >= Date.now() - 7 * 864e5);
  lines.push("### Spikes in the last 7 days");
  lines.push(recent.length ? recent.map((x) => `- **${x.day}**: ${money(x.cost)} (usual ${money(x.usual)}), mostly ${x.account}`).join("\n") : "None.");
  return lines.join("\n");
}

function alertBody(s, a) {
  const who = (a.github ?? []).filter(Boolean).map((h) => `@${String(h).replace(/^@/, "")}`).join(" ");
  return [
    `${ICON[a.status]} **${a.name}** (${a.id}) is **${a.status.toLowerCase()}** for ${s.month}.`,
    "",
    "| Month to date | Forecast month end | Monthly budget | Used so far |",
    "| ---: | ---: | ---: | ---: |",
    `| ${money(a.monthToDate)} | ${money(a.forecast)} | ${money(a.budget)} | ${a.budgetUsedPct?.toFixed(0)}% |`,
    "",
    a.topServices.length ? `Top services: ${a.topServices.map((x) => `${x.service} ${money(x.cost)}`).join(", ")}.` : "",
    "",
    `Status: ${a.status}`,
    `Updated: ${s.generatedAt}`,
    "",
    `[Open the dashboard](${s.dashboardUrl}/?account=${a.id})${who ? ` · Owners: ${who}` : ""}`,
    "",
    "This issue is managed by the FinOps daily report workflow. It closes automatically when the account is back on track.",
  ].join("\n");
}

function digestText(s) {
  const t = s.totals;
  const lines = [];
  lines.push(`*FinOps daily digest ${s.generatedAt.slice(0, 10)}*${s.demo ? " (demo data)" : ""}`);
  lines.push(`Month to date ${money(t.monthToDate)} · forecast ${money(t.forecast)} · last month ${money(t.lastMonth)} (${pct(t.changeVsLastMonth)})`);
  const risky = s.accounts.filter((a) => a.status === "Over budget" || a.status === "At risk");
  if (risky.length) lines.push(`Budgets: ${risky.map((a) => `${ICON[a.status]} ${a.name} ${money(a.forecast)} vs ${money(a.budget)}`).join("; ")}`);
  if (s.anomalies?.length) lines.push(`Anomalies (7 days): ${s.anomalies.slice(0, 5).map((x) => `${x.day} ${x.service} +${money(x.impact)} (${x.account})`).join("; ")}`);
  if (s.savings) lines.push(`Savings available: ${money(s.savings.monthly)}/month in ${s.savings.count} recommendations${s.waste ? `, plus ${money(s.waste.monthly)}/month of waste` : ""}`);
  lines.push(`Dashboard: ${s.dashboardUrl}`);
  return lines.join("\n");
}

async function postJson(core, name, url, body) {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) core.warning(`${name} webhook returned HTTP ${r.status}`);
    else core.info(`Posted digest to ${name}`);
  } catch (e) {
    core.warning(`${name} webhook failed: ${e.message}`);
  }
}

async function sendDigests(core, s) {
  const text = digestText(s);
  if (process.env.SLACK_WEBHOOK_URL) await postJson(core, "Slack", process.env.SLACK_WEBHOOK_URL, { text });
  if (process.env.TEAMS_WEBHOOK_URL) {
    await postJson(core, "Teams", process.env.TEAMS_WEBHOOK_URL, {
      type: "message",
      attachments: [{
        contentType: "application/vnd.microsoft.card.adaptive",
        content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4",
          body: text.split("\n").map((l, i) => ({ type: "TextBlock", text: l.replace(/\*/g, ""), wrap: true, weight: i === 0 ? "Bolder" : "Default" })) },
      }],
    });
  }
  if (process.env.GENERIC_WEBHOOK_URL) await postJson(core, "Webhook", process.env.GENERIC_WEBHOOK_URL, { source: "finops-hub", text, summary: s });
}

module.exports = async ({ github, context, core }) => {
  const repo = context.repo;
  const base = (process.env.FINOPS_URL || "https://finops-hub.amplify.app").replace(/\/+$/, "");
  const headers = { accept: "application/json" };
  if (process.env.FINOPS_PASSWORD) {
    headers.authorization = "Basic " + Buffer.from(`github:${process.env.FINOPS_PASSWORD}`).toString("base64");
  }

  const res = await fetch(`${base}/api/summary?refresh=1`, { headers });
  if (!res.ok) {
    core.setFailed(`Dashboard ${base}/api/summary returned HTTP ${res.status}. Check FINOPS_URL and FINOPS_DASHBOARD_PASSWORD.`);
    return;
  }
  const s = await res.json();
  const md = reportMarkdown(s);

  // 1) Job summary (visible on the workflow run page) + Slack / Teams / webhook digest
  await core.summary.addRaw(md).write();
  await sendDigests(core, s);

  // 2) One long-lived report issue: body = latest report, one comment per day = history
  await ensureLabel(github, repo, REPORT_LABEL, "1d76db", "Daily cost report from FinOps Hub");
  await ensureLabel(github, repo, ALERT_LABEL, "d93f0b", "Account over or at risk of going over its monthly budget");
  const reports = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", labels: REPORT_LABEL, per_page: 100 });
  let report = reports.find((i) => i.title === REPORT_TITLE && !i.pull_request);
  if (!report) {
    report = (await github.rest.issues.create({ ...repo, title: REPORT_TITLE, body: md, labels: [REPORT_LABEL] })).data;
    core.info(`Created report issue #${report.number}`);
  } else {
    await github.rest.issues.update({ ...repo, issue_number: report.number, body: md });
  }
  await github.rest.issues.createComment({ ...repo, issue_number: report.number, body: md });

  // 3) Budget alerts: one open issue per account that is over budget or at risk
  const open = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: "open", labels: ALERT_LABEL, per_page: 100 });
  const byAccount = new Map(open.filter((i) => !i.pull_request).map((i) => [(i.title.match(/\((\d{12})\)/) || [])[1], i]));
  const alerting = s.accounts.filter((a) => a.status === "Over budget" || a.status === "At risk");

  for (const a of alerting) {
    const title = `Budget alert: ${a.name} (${a.id})`;
    const body = alertBody(s, a);
    const existing = byAccount.get(a.id);
    if (!existing) {
      const created = await github.rest.issues.create({ ...repo, title, body, labels: [ALERT_LABEL] });
      core.warning(`${a.name} is ${a.status}: opened #${created.data.number}`);
    } else {
      const before = (existing.body.match(/^Status: (.+)$/m) || [])[1];
      await github.rest.issues.update({ ...repo, issue_number: existing.number, title, body });
      if (before && before !== a.status) {
        const who = (a.github ?? []).map((h) => `@${String(h).replace(/^@/, "")}`).join(" ");
        await github.rest.issues.createComment({ ...repo, issue_number: existing.number, body: `${ICON[a.status]} Status changed from **${before}** to **${a.status}**: ${money(a.monthToDate)} spent, ${money(a.forecast)} forecast, budget ${money(a.budget)}. ${who}`.trim() });
      }
    }
  }
  for (const [id, issue] of byAccount) {
    if (!id || alerting.some((a) => a.id === id)) continue;
    const acct = s.accounts.find((a) => a.id === id);
    await github.rest.issues.createComment({ ...repo, issue_number: issue.number, body: `🟢 Back on track (${acct ? acct.status : "no longer in the bill"}). Closing.` });
    await github.rest.issues.update({ ...repo, issue_number: issue.number, state: "closed", state_reason: "completed" });
  }

  // 4) Make the run fail (red X + GitHub's failure email) when an account is over budget
  const over = s.accounts.filter((a) => a.status === "Over budget");
  for (const f of s.sources.filter((x) => !x.ok)) core.warning(`Billing source ${f.accountId}: ${f.error}`);
  if (over.length && (process.env.FAIL_ON_OVER_BUDGET || "true").toLowerCase() !== "false") {
    core.setFailed(`${over.length} account(s) over budget: ${over.map((a) => a.name).join(", ")}`);
  }
  core.info(`Report posted to #${report.number}; ${alerting.length} account(s) alerting.`);
};
