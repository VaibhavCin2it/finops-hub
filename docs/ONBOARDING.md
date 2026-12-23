# Onboarding an AWS account to FinOps Hub

FinOps Hub runs in the **hub account `854669817054` (WCG)**. Every other account is connected by deploying one
CloudFormation stack in it. The stack creates a read-only role, `FinOpsAthenaRole`, that only the hub app can use. It
also creates that account's own daily bill export (CUR 2.0 into S3, read through Athena).

> **Rule 1:** `HubAccountId` is always `854669817054`, in every account. It is never the account you are connecting.
> The script below sets it for you.
>
> **Rule 2:** Each account needs **one** stack. `finops-billing-source` gives costs and scans.
> `finops-hub-member-role` gives scans only. The two stacks cannot exist together in one account.

## Option A: one account at a time (recommended, works without the management account)

For each account:

1. Sign in to the AWS console **as an administrator of the account you are connecting**. Check the account ID in
   the top-right menu.
2. Open **CloudShell** (the `>_` icon) and set the region to **us-east-1** (N. Virginia).
3. Paste this, using that account's 12-digit ID:

   ```bash
   curl -sO https://raw.githubusercontent.com/VaibhavCin2it/finops-hub/main/infra/onboard-account.sh && bash onboard-account.sh <ACCOUNT_ID>
   ```

4. Wait for `Done: account … is connected`. This takes about 2–3 minutes.
5. Open the Admin page (`/admin`) and press **↻ Refresh**:
   - The account shows **Scans: on** within 30 minutes.
   - It shows **Cost: Own export** right away. The first cost data arrives within 24 hours, because AWS delivers
     bill exports once a day.

The Admin page has the same command, already filled in, under **Connect this account** next to every account that is
not connected yet.

### What the script does

| Step | Check / action |
|---|---|
| 1 | Stops if you are signed in to a different account than the one you named. |
| 2 | Shows the organization's management account, if AWS lets it be seen. |
| 3 | Removes a **failed** leftover stack (`ROLLBACK_COMPLETE`). It asks before replacing an active scan-only stack: you type `YES`. |
| 4 | Deploys `finops-billing-source` with `HubAccountId=854669817054`. If AWS refuses, it prints AWS's reason. |
| 5 | Confirms `FinOpsAthenaRole` trusts the hub. |

You can run it again at any time. A second run updates the stack in place, so it also repairs an account that was set
up with the wrong `HubAccountId`.

### Check that everything works

The Admin page has a **Permissions check** table. For each connected account it tests, live:
- the hub's access to the account
- both bill-export tables
- the EC2 inventory scan
- AWS Budgets
- Cost Optimization Hub
- Compute Optimizer

Next to each failure it shows the fix. A red banner names any account whose stack is from an older template. Run the
script in that account and the banner goes away.

The script also switches on **Cost Optimization Hub** and **Compute Optimizer** in the account. Both are free, and the
app needs them to show rightsizing and Savings Plan recommendations. In an organization, AWS may only let the
management account turn them on; the script says so if that happens.

### Turning on actions (gp2→gp3, stop idle resources, add missing tags, create budgets)

Actions need three switches. The app shows which one is missing.

1. **Repository setting:** `actions.enabled` in `finops.config.json`. It is already `true`.
2. **App password:** in the Amplify console, go to the app, then **Hosting → Environment variables**. Add
   `FINOPS_ACTIONS_PASSWORD`, a secret of at least 12 characters that only operators know, then redeploy.
3. **Each account where actions should run:** run the script with `--actions`:

   ```bash
   bash onboard-account.sh <ACCOUNT_ID> --actions
   ```

Every action still runs a dry run first. It then asks for the password and a typed confirmation word, and it is
written to the activity log.

## Option B: all accounts at once (management account only)

Use this only if you can sign in to the organization's **management account**. To find out which account that is, run
this from any member account:

```bash
aws organizations describe-organization --query 'Organization.[MasterAccountId,MasterAccountEmail]' --output text
```

Then, in that management account's CloudShell, run steps 2 and 3 from the Admin page exactly as they are shown:

- Step 2 sets up the organization-wide bill export, which covers the costs of every account.
- Step 3 is a StackSet that puts the scan role into every member account, including accounts added later.

From any other account these commands fail with errors like these:
- `You must be the management account…`
- `ListRoots … AccessDenied`
- `OrganizationalUnitIds … '[]'`

## Troubleshooting

| Error | Cause | Fix |
|---|---|---|
| Account stays "not connected" after a successful deploy | `HubAccountId` was set to the account's own ID | Run the script again in that account |
| `FinOpsAthenaRole already exists` | Both stacks deployed in one account | Run the script, which offers to replace the scan-only stack |
| `You must be the management account…` | StackSet command run in a member account | Use Option A, or run it in the management account |
| `ROLLBACK_COMPLETE` | A first attempt failed | Run the script, which clears it and retries |
| Pages say "no identity-based policy allows …" | The account's stack is from an older template | Run the script in that account; the error box names it |
| Organization tile "Not detected" | An organization policy (SCP) blocks the lookup | Nothing breaks. Optionally, set `organization.managementAccountId` in `finops.config.json` |

## Removing an account

In that account, delete the stack:

```bash
aws cloudformation delete-stack --region us-east-1 --stack-name finops-billing-source
```

Deleting the stack keeps the S3 bucket that holds past bill data. Empty and delete that bucket yourself if you no
longer need it.
