# FinOps Hub for the new AWS Amplify

A low-cost FinOps dashboard for your AWS accounts, deployed on the new AWS Amplify from GitHub.

- **App**: one Next.js page, server-rendered on Amplify. No database, no backend to manage.
- **Cost data**: your AWS bill (CUR 2.0 export in S3), read with Amazon Athena, cached for 60 minutes.
- **Shows**: month-to-date and last-month spend per account, budget vs actual, 6-month trend, top services.
- **Settings**: names, owners and budgets in `finops.config.json` (edit it on GitHub; Amplify redeploys).
- **Access**: public by default. Set `FINOPS_DASHBOARD_PASSWORD` to require a password.

## Deploy (all in the browser)

### 1. Put the code on GitHub
github.com/new → name `finops-hub` → Private or Public → Create repository → **uploading an existing file** →
drag in everything inside the unzipped folder → **Commit changes**.

### 2. Turn on the bill export (AWS console, region us-east-1)
CloudFormation → Create stack → With new resources → Upload a template file → `infra/finops-billing-source.yaml`
→ stack name `finops-billing-source`, **HubAccountId** = this account's 12-digit ID → Next → Next →
tick the IAM acknowledgement → Submit → wait for CREATE_COMPLETE.
Open the stack's **Outputs** tab and copy **AmplifyEnvironmentRoleArn**.

### 3. Create the Amplify app
AWS Amplify → Create new app → GitHub → allow access → repository `finops-hub`, production branch `main`.
Keep the app name `finops-hub`. Check the settings Amplify read from `amplify.jsonc`:
install `npm ci`, build `npx @aws-amplifygen3/adapter-nextjs`, output directory `.amplify`.
Optional: add environment variable `FINOPS_DASHBOARD_PASSWORD`. → **Create and deploy**.

### 4. Give the app its AWS role (AWS CloudShell, one command)
Open CloudShell (the `>_` icon in the console's top bar) in the same region as the Amplify app and run:
```bash
aws amplifygen3 env edit --app finops-hub --env production \
  --role-arn <AmplifyEnvironmentRoleArn from step 2> --role-permissions-mode full
```
Then redeploy: Amplify console → your app → redeploy the latest deployment, or commit any small change on GitHub.

### 5. Open your URL
Amplify shows the production URL on the app page. AWS delivers the first bill data within 24 hours of step 2;
until then the page says "No cost data yet". Use **Refresh now** to skip the 60-minute cache.

## Troubleshooting
| Message on the page | Fix |
| --- | --- |
| `Region is missing` / `Could not load credentials` | Step 4 not done, or not redeployed after it |
| `AccessDenied ... sts:AssumeRole` | Step 2 stack missing, wrong HubAccountId, or step 4 used another role |
| `Athena FAILED` / "No cost data yet" | First export not delivered yet: wait up to 24 hours |
| CloudShell: `aws: error: argument command: Invalid choice` | CLI too old; update it, then retry step 4 (see below) |

Update the AWS CLI in CloudShell:
```bash
curl -s "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o awscliv2.zip && unzip -qo awscliv2.zip && sudo ./aws/install --update
```

## More payer accounts
Deploy `infra/finops-billing-source.yaml` in each other payer account (us-east-1) with HubAccountId = the account
that hosts Amplify, then list them in `finops.config.json`:
```json
"billingSources": [
  { "accountId": "111111111111", "name": "Main organization" },
  { "accountId": "222222222222", "name": "Second organization" }
]
```
