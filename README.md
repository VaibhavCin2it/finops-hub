# FinOps Hub for the new AWS Amplify

A low-cost FinOps platform for your AWS accounts: 16 dashboards covering the whole FinOps lifecycle,
deployed on the new AWS Amplify from GitHub. No database and no servers to run; your billing data never leaves your account.

| Inform | Optimize | Operate |
| --- | --- | --- |
| **Overview**: month to date, forecast, 30-day run rate, savings available, "needs attention" list | **Recommendations**: Cost Optimization Hub (rightsize, idle, Graviton, Savings Plans, RIs) + Compute Optimizer | **Tag governance**: every resource checked for the mandatory tags; tag policy, SCP and Cloud Custodian files |
| **Cost Explorer**: any dimension, tag or cost centre, daily or monthly, unblended or amortized | **Waste scan**: unattached volumes, unused IPs, old snapshots, long-stopped instances, idle load balancers, all regions | **KPI scorecard**: allocation, tag compliance, forecast accuracy, coverage, utilisation, ESR, waste, anomalies vs targets |
| **Allocation & showback**: cost-centre tag, shared-cost pools (even / proportional / fixed %), untagged spend | **Commitments**: SP / RI utilisation and coverage gauges, effective savings rate, what to buy next | **Unit economics**: cost per order / customer / transaction |
| **Chargeback**: balanced ERP journal (cost centre → GL), CSV and Excel | **Non-prod scheduling**: office-hours stop/start for instances tagged non-production | **FOCUS 1.0** data view and CSV |
| **Budgets**: forecast with 80% interval, account / cost-centre / AWS Budgets | **Opt-in actions**: dry run first, password, typed confirmation, snapshot before delete | **Reports & alerts**: monthly Excel pack, Slack / Teams / webhook digest, GitHub issues |
| **Anomalies**: per-service detection + AWS ML anomaly emails; **Kubernetes**: EKS cost per cluster | | |

Every page has a demo mode (`?demo=1`, or **View demo**).

## Costs
- Amplify hosting: within the free tier for a small team, then a few dollars a month.
- Athena: $5 per TB scanned, 10 MB minimum per query; the bill tables are small, so cents per month. Capped at 1 GB per query.
- Data Exports, Cost Optimization Hub, Compute Optimizer, Budgets (read), Anomaly Detection: free. No Cost Explorer API calls.

## Deploy (first time)
1. **GitHub**: put this repository on GitHub (fork or upload).
2. **Bill exports + role** (AWS console, region us-east-1, CloudShell):
   ```bash
   curl -sO https://raw.githubusercontent.com/<you>/finops-hub/main/infra/finops-billing-source.yaml
   aws cloudformation deploy --region us-east-1 --template-file finops-billing-source.yaml \
     --stack-name finops-billing-source --capabilities CAPABILITY_NAMED_IAM \
     --parameter-overrides HubAccountId=$(aws sts get-caller-identity --query Account --output text)
   ```
3. **Amplify**: AWS Amplify → Create new app → GitHub → this repository, branch `main` → Create and deploy.
4. **Give the app its role** (CloudShell):
   ```bash
   aws amplifygen3 env edit --app finops-hub --env production \
     --role-arn arn:aws:iam::<account-id>:role/FinOpsHubComputeRole --role-permissions-mode full
   ```
   Then redeploy. AWS delivers the first bill data within 24 hours.

## Upgrade an existing install to v4
Run in CloudShell (us-east-1). It adds the detailed export (tags, regions, commitments), the `cur2_detail` table and read access for the new pages. Existing data and settings are kept.
```bash
curl -sO https://raw.githubusercontent.com/<you>/finops-hub/main/infra/finops-billing-source.yaml
aws cloudformation deploy --region us-east-1 --template-file finops-billing-source.yaml \
  --stack-name finops-billing-source --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides HubAccountId=$(aws sts get-caller-identity --query Account --output text)
```
Then, once each:
- **Billing → Cost Optimization Hub → Enable**, and **Compute Optimizer → Opt in** (free).
- **Billing → Cost allocation tags**: activate `CostCentre` (and your other mandatory tags, plus `eks:cluster-name` if you run EKS).
- Allocation, chargeback, commitments, Kubernetes, FOCUS and region / tag views fill in within 24 hours (the detailed export starts with the current month; ask AWS Support to backfill earlier months if you need them).

## v6: Action Center, more actions, Savings Plan planner

- **Action Center** (`/actions`): every opportunity in one list (waste, rightsizing, Graviton, gp2→gp3, commitments, non-prod scheduling, missing tags, accounts without a budget, open anomalies). Filter, search, sort, select many, set status (Open, In progress, Done, Dismissed), owner and note, export CSV. Realized savings add up as items are done; an activity log records status changes and actions.
  Shared with the team after the hub stack update (it adds the private bucket `finops-hub-state-<account>`) and with `FINOPS_ACTIONS_PASSWORD` set; otherwise changes stay in your browser.
- **New opt-in actions** (same safety: dry run, actions password, typed confirmation): move gp2 volumes to gp3 at the same baseline performance (`MODIFY`), add missing mandatory tags without overwriting existing ones (`TAG`), create a monthly AWS Budget with 80% actual / 100% forecast email alerts (`CREATE`). Update stacks with `EnableActions=true` to allow them.
- **Savings Plan planner** (`/planner`): drag the hourly commitment and discount to see coverage, utilisation, net saving and how much to buy, with conservative and best-value presets, from the last 60 days of eligible EC2, Fargate and Lambda usage.

## v5: top navigation, billing centres, AI costs

- **Top navigation** with grouped menus (Inform, Optimize, Operate, Admin) and **Ctrl K search** across pages, accounts and actions.
- **Interactive daily charts** (Overview, each account, AI costs): 14/30/60/90 days or this month; by service, total with 7-day average, or cumulative; click a legend entry to hide it, double-click to see only that one.
- **Rule-based dimensions** (`dimensions` in `finops.config.json`): group accounts and services into business views such as Customer or Workload. Every dimension is also a "Group by" option in Cost Explorer.
- **Billing centres** (`/billing-centres`): cost per customer or business unit per month, with markup for rebilling (`billing.markupPct`, never applied to tax) and invoice lines as CSV or Excel.
- **AI & token costs** (`/ai-costs`): Bedrock and other AI services by day, account and model, input vs output vs cache cost (models need the detailed export).

The starting Customer grouping of the 12 accounts is a guess from the account names: check it in `finops.config.json` → `dimensions` and set each customer's markup in `billing.markupPct`.

## Sign-in, users and roles

Email and password sign-in with Admin, Operator and Viewer roles. Turn it on with `FINOPS_ADMIN_EMAIL` and `FINOPS_ADMIN_PASSWORD` in the Amplify environment variables; see [docs/USERS.md](docs/USERS.md).

## Multiple AWS accounts (AWS accounts and Accounts & onboarding pages)

**Connect one account:** in that account's CloudShell (us-east-1) run
`curl -sO https://raw.githubusercontent.com/VaibhavCin2it/finops-hub/main/infra/onboard-account.sh && bash onboard-account.sh <ACCOUNT_ID>`.
Step-by-step guide and troubleshooting: [docs/ONBOARDING.md](docs/ONBOARDING.md). `HubAccountId` is always `854669817054`.

All accounts are listed in `finops.config.json` under `accounts` (name, owner, budget). The app also finds them by itself:

1. **Update the hub stack** (account 854669817054) with the latest `infra/finops-billing-source.yaml`. It adds `organizations:DescribeOrganization`, so the hub learns your organization and its management account.
2. **Deploy the same stack in the management account** (us-east-1, `HubAccountId=854669817054`). Its bill export covers every member account, and the hub lists every account's name and owner email from AWS Organizations. Once it has data (within 24 hours), the hub uses it in place of member-account exports, so nothing is counted twice.
3. **Deploy the scan role to all member accounts** with the StackSet command on the *Accounts & onboarding* page (`/admin`).

No access to the management account? Run the billing stack (own costs) or `infra/finops-member-role.yaml` (scans only) in each account you administer. The hub detects bill exports and roles automatically every 30 minutes; no config edit is needed.

Owner emails are partly hidden while the dashboard is public. Set `FINOPS_DASHBOARD_PASSWORD` in Amplify, or `organization.showEmails` (`always` / `withPassword` / `never`) in `finops.config.json`.

## Settings (`finops.config.json`, edit on GitHub; Amplify redeploys)
| Key | What it does |
| --- | --- |
| `accounts` | Names, owners, monthly budgets and GitHub handles per account |
| `allocation.tagKey`, `allocation.sharedCosts` | The cost-centre tag, and shared pools split `even`, `proportional` or `fixed` |
| `costCentres` | Name, GL account, company code, owner and budget per cost centre; `defaultGlAccount`, `clearingGlAccount` for the journal |
| `mandatoryTags`, `environmentTag`, `nonProdValues` | Tag governance and which environments count as non-production |
| `scheduleTag`, `scheduleValue` | Instances tagged `Schedule = office-hours` are stopped at night |
| `unitMetrics` | Business volumes per month for unit economics |
| `kpiTargets` | Targets on the KPI scorecard |
| `scanAccounts`, `scanRegions` | Extra member accounts (deploy `infra/finops-member-role.yaml` in each) and regions to scan (empty = regions in the bill) |
| `actions.enabled` | Opt-in actions (see below) |

## Opt-in actions (off by default)
Three switches must all be on: the stack parameter `EnableActions=true` (adds the write policy), `"actions": { "enabled": true }` in the config,
and an Amplify environment variable `FINOPS_ACTIONS_PASSWORD` (12+ characters, then redeploy). Every action runs as an EC2 dry run first,
needs the actions password and a typed confirmation (`DELETE`, `STOP`, `START`), snapshots a volume before deleting it, and can only stop
instances whose `Environment` tag is a non-production value (IAM enforces the same rule). Actions are logged in CloudTrail.

## GitHub integration
| Workflow | When | What |
| --- | --- | --- |
| FinOps daily report | 05:17 UTC daily | Report issue, budget alert issues, Slack / Teams / webhook digest (secrets `FINOPS_SLACK_WEBHOOK_URL`, `FINOPS_TEAMS_WEBHOOK_URL`, `FINOPS_WEBHOOK_URL`) |
| Non-prod schedule | Weekdays 07:00 / 19:00 SAST | Starts / stops scheduled non-prod instances (variable `FINOPS_SCHEDULE_ENABLED=true`, secret `FINOPS_ACTIONS_PASSWORD`) |
| Monthly chargeback | 3rd of the month | Journal CSV + Excel pack as artifacts, issue for finance |
| Build check | Every PR and push | Type check + the exact Amplify build |

If you set `FINOPS_DASHBOARD_PASSWORD` on Amplify, add the same value as a repository secret so the workflows can read the app.

## Access
Public by default. Set `FINOPS_DASHBOARD_PASSWORD` in Amplify's environment variables (then redeploy) to require a password.

## Troubleshooting
| Message | Fix |
| --- | --- |
| `Could not load credentials` / `This app's AWS role could not be used` | Step 4 not done, or not redeployed after it |
| `AccessDenied ... sts:AssumeRole` | Stack missing, wrong HubAccountId, or the Amplify env uses another role |
| "Needs the detailed bill export" | Run the v4 upgrade command; data arrives within 24 hours |
| "Turn on Cost Optimization Hub" | Enable it (and Compute Optimizer) in the Billing console |
| CloudShell `Invalid choice` | Update the AWS CLI: `curl -s "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o a.zip && unzip -qo a.zip && sudo ./aws/install --update` |
