#!/usr/bin/env bash
# FinOps Hub: connect ONE AWS account (its own costs + read-only scans).
#
# Run in AWS CloudShell, signed in to the account you want to connect, as an administrator:
#   curl -sO https://raw.githubusercontent.com/VaibhavCin2it/finops-hub/main/infra/onboard-account.sh
#   bash onboard-account.sh <12-digit id of the account you mean to connect> [--actions]
#
# --actions  also allows the hub's opt-in actions in this account (each action still needs a dry run,
#            the actions password and a typed confirmation in the app).
#
# Safe to run again: it updates the existing stack in place (this also repairs a wrong HubAccountId).
# You never type the hub ID: it is fixed below.
set -uo pipefail

HUB_ACCOUNT_ID="854669817054"          # account that runs the FinOps Hub app (WCG). Never change per account.
REGION="us-east-1"
STACK="finops-billing-source"
OLD_STACK="finops-hub-member-role"
RAW="https://raw.githubusercontent.com/VaibhavCin2it/finops-hub/main/infra"

red() { printf '\033[31m%s\033[0m\n' "$*"; }
grn() { printf '\033[32m%s\033[0m\n' "$*"; }
ylw() { printf '\033[33m%s\033[0m\n' "$*"; }
die() { red "STOP: $*"; exit 1; }

EXPECTED="${1:-}"
ACTIONS=""
[ "${2:-}" = "--actions" ] && ACTIONS="true"
[[ "$EXPECTED" =~ ^[0-9]{12}$ ]] || die "give the 12-digit ID of the account to connect, e.g.  bash onboard-account.sh 699475950186"

echo "== 1/5  Which account am I in?"
ACCOUNT=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) || die "AWS CLI is not signed in. Open CloudShell from the AWS console of the account."
echo "Signed in to $ACCOUNT"
[ "$ACCOUNT" = "$EXPECTED" ] || die "you are signed in to $ACCOUNT, not $EXPECTED. Switch account in the console (top right), open CloudShell again, rerun."
[ "$ACCOUNT" = "$HUB_ACCOUNT_ID" ] && ylw "This is the hub account itself: the stack also keeps the app's own role (FinOpsHubComputeRole) up to date."

echo "== 2/5  Organization"
MGMT=$(aws organizations describe-organization --query Organization.MasterAccountId --output text 2>/dev/null || true)
if [ -n "$MGMT" ] && [ "$MGMT" != "None" ]; then
  echo "Organization management account: $MGMT"
  [ "$ACCOUNT" = "$MGMT" ] && ylw "This is the MANAGEMENT account: its bill export will include every member account."
else
  echo "Organization not visible from here (not in an organization, or blocked by policy). Continuing: this account's own costs will be connected."
fi

echo "== 3/5  Existing FinOps stacks"
OWNER=$(aws cloudformation describe-stack-resources --region "$REGION" --physical-resource-id FinOpsAthenaRole --query 'StackResources[0].StackName' --output text 2>/dev/null || true)
[ "$OWNER" = "None" ] && OWNER=""
if [ -n "$OWNER" ]; then
  echo "FinOpsAthenaRole belongs to stack: $OWNER"
  case "$OWNER" in
    StackSet-*) ylw "It comes from a StackSet run in the management account (scan role). This script leaves it alone."
                ylw "Scans work already; to update it, update the StackSet in the management account. Costs come from the organization export."
                STACKSET_ONLY=1 ;;
    "$OLD_STACK") ;;
    *) [ "$OWNER" != "$STACK" ] && { ylw "Updating that stack in place (named $OWNER)."; STACK="$OWNER"; } ;;
  esac
fi
st() { aws cloudformation describe-stacks --region "$REGION" --stack-name "$1" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo NONE; }
OLD=$(st "$OLD_STACK"); CUR=$(st "$STACK")
echo "$OLD_STACK: $OLD"; echo "$STACK: $CUR"
case "$OLD" in
  NONE) ;;
  ROLLBACK_COMPLETE|DELETE_FAILED|CREATE_FAILED)
    ylw "$OLD_STACK is a failed leftover holding nothing. Removing it (only that failed stack)."
    aws cloudformation delete-stack --region "$REGION" --stack-name "$OLD_STACK"
    aws cloudformation wait stack-delete-complete --region "$REGION" --stack-name "$OLD_STACK" || die "could not delete $OLD_STACK; delete it in the CloudFormation console, then rerun." ;;
  *_IN_PROGRESS) die "$OLD_STACK is busy ($OLD). Wait a minute and rerun." ;;
  *)
    ylw "$OLD_STACK (scan role only) is active and owns FinOpsAthenaRole, so $STACK cannot be added next to it."
    read -r -p "Replace it with $STACK (adds this account's costs; scans stay on)? Type YES: " a
    [ "$a" = "YES" ] || die "nothing changed. The account keeps scans only."
    aws cloudformation delete-stack --region "$REGION" --stack-name "$OLD_STACK"
    aws cloudformation wait stack-delete-complete --region "$REGION" --stack-name "$OLD_STACK" || die "could not delete $OLD_STACK." ;;
esac
case "$CUR" in
  ROLLBACK_COMPLETE) ylw "$STACK is a failed first attempt; removing it before retrying."
    aws cloudformation delete-stack --region "$REGION" --stack-name "$STACK"
    aws cloudformation wait stack-delete-complete --region "$REGION" --stack-name "$STACK" || die "could not delete failed $STACK." ;;
  *_IN_PROGRESS) die "$STACK is busy ($CUR). Wait and rerun." ;;
esac

echo "== 4/5  Deploy $STACK (HubAccountId=$HUB_ACCOUNT_ID${ACTIONS:+, EnableActions=true})"
PARAMS=(HubAccountId="$HUB_ACCOUNT_ID")
[ -n "$ACTIONS" ] && PARAMS+=(EnableActions=true)
if [ -n "${STACKSET_ONLY:-}" ]; then
  echo "Skipped (role managed by a StackSet)."
else
curl -fsSO "$RAW/finops-billing-source.yaml" || die "could not download the template."
if ! aws cloudformation deploy --region "$REGION" --stack-name "$STACK" --template-file finops-billing-source.yaml \
     --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset --parameter-overrides "${PARAMS[@]}"; then
  red "Deploy failed. The reason AWS gave:"
  aws cloudformation describe-stack-events --region "$REGION" --stack-name "$STACK" \
    --query "StackEvents[?contains(ResourceStatus,'FAILED')].[LogicalResourceId,ResourceStatusReason]" --output text | head -5
  exit 1
fi
fi

echo "== 4b    Free recommendation services (Cost Optimization Hub, Compute Optimizer)"
aws cost-optimization-hub update-enrollment-status --region us-east-1 --status Active >/dev/null 2>&1 \
  && echo "Cost Optimization Hub: enrolled" || ylw "Cost Optimization Hub: could not enrol here (in an organization the management account may have to enable it)."
aws compute-optimizer update-enrollment-status --region us-east-1 --status Active >/dev/null 2>&1 \
  && echo "Compute Optimizer: active" || ylw "Compute Optimizer: could not opt in here (the management account may have to)."

echo "== 5/5  Check"
TRUST=$(aws iam get-role --role-name FinOpsAthenaRole --query 'Role.AssumeRolePolicyDocument.Statement[0].Principal.AWS' --output text 2>/dev/null)
echo "FinOpsAthenaRole trusts: $TRUST"
[[ "$TRUST" == *"$HUB_ACCOUNT_ID"* ]] || die "the role does not trust the hub. Rerun this script."
POL=$(aws iam list-role-policies --role-name FinOpsAthenaRole --query 'PolicyNames' --output text 2>/dev/null)
echo "Role policies: $POL"
[[ "$POL" == *FinOpsReadOnly* ]] || [ -n "${STACKSET_ONLY:-}" ] || die "the role is missing its read-only policy. Rerun this script; if it repeats, send the output to your FinOps admin."
grn "Done: account $ACCOUNT is connected to FinOps Hub ($HUB_ACCOUNT_ID)."
echo "Scans work within 30 minutes (Admin page > Refresh). AWS delivers the first cost data within 24 hours."
