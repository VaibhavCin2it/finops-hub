import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  EC2Client, DescribeVolumesCommand, DescribeSnapshotsCommand, CreateSnapshotCommand, DeleteVolumeCommand,
  ReleaseAddressCommand, DeleteSnapshotCommand, DescribeInstancesCommand, StopInstancesCommand, StartInstancesCommand, ModifyVolumeCommand,
} from "@aws-sdk/client-ec2";
import { ResourceGroupsTaggingAPIClient, GetResourcesCommand, TagResourcesCommand } from "@aws-sdk/client-resource-groups-tagging-api";
import { BudgetsClient, DescribeBudgetsCommand, CreateBudgetCommand } from "@aws-sdk/client-budgets";
import { config } from "./config";
import { clientFor, scanAccounts, errText } from "./aws";
import { clearCache } from "./cache";
import { nonProdInstances, gp3Plan } from "./optimize";
import { logActivity } from "./state";
import type { ActionKind } from "./optimize";
import { loginEnabled } from "./session-core";

const password = () => process.env.FINOPS_ACTIONS_PASSWORD ?? "";

export function actionsStatus(role?: string): { enabled: boolean; reason: string; login: boolean } {
  const login = loginEnabled();
  if (!config.actionsEnabledInConfig) return { enabled: false, login, reason: 'Actions are off. Set "actions": { "enabled": true } in finops.config.json.' };
  if (login) {
    if (role && role !== "admin" && role !== "operator") return { enabled: false, login, reason: "Your role (Viewer) is read-only. Ask an admin for the Operator role to run actions." };
    return { enabled: true, login, reason: "Actions are on for Admins and Operators. Each one runs as a dry run first and needs a typed confirmation; it is logged with your email." };
  }
  if (password().length < 12) return { enabled: false, login, reason: "Actions need an actions password: set FINOPS_ACTIONS_PASSWORD (12+ characters) in the Amplify environment variables and redeploy." };
  return { enabled: true, login, reason: "Actions are on. Each one runs as an EC2 dry run first, and needs the actions password and a typed confirmation." };
}

function passwordOk(given: string) {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(password()).digest();
  return password().length >= 12 && timingSafeEqual(a, b);
}

export const CONFIRM: Record<ActionKind, string> = {
  deleteVolume: "DELETE", deleteSnapshot: "DELETE", releaseAddress: "DELETE", stopInstance: "STOP", startInstance: "START",
  modifyVolumeGp3: "MODIFY", tagResource: "TAG", createBudget: "CREATE",
};
const ID: Record<ActionKind, RegExp> = {
  deleteVolume: /^vol-[0-9a-f]{8,17}$/, deleteSnapshot: /^snap-[0-9a-f]{8,17}$/, releaseAddress: /^eipalloc-[0-9a-f]{8,17}$/,
  stopInstance: /^i-[0-9a-f]{8,17}$/, startInstance: /^i-[0-9a-f]{8,17}$/,
  modifyVolumeGp3: /^vol-[0-9a-f]{8,17}$/,
  tagResource: /^arn:aws[\w-]*:[a-z0-9-]+:[a-z0-9-]*:\d{12}:[\w\-./:+=@,]{1,800}$/,
  createBudget: /^\d{12}$/,
};
/** Services whose tags the Tagging API adds without replacing the existing set. S3 is left out on purpose. */
const TAGGABLE = /^arn:aws[\w-]*:(ec2|rds|lambda|elasticloadbalancing|dynamodb|ecs|eks|elasticache|sns|sqs|logs|kms|secretsmanager|cloudfront|efs|elasticfilesystem):/;
const TAG_VALUE = /^[\w .:/=+\-@]{1,128}$/;
const EMAIL = /^[^\s@,;]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
export const BUDGET_NAME = "finops-hub-monthly";

export type ActionRequest = { kind: ActionKind; account: string; region: string; resourceId: string; password: string; confirm: string; dryRunOnly: boolean; params?: Record<string, string>; actor?: { email: string; role: string }; trusted?: boolean };
export type ActionResult = { ok: boolean; dryRun: boolean; message: string };

/** EC2 dry run: true if IAM allows it, otherwise throws a readable error. */
async function dry(fn: () => Promise<unknown>): Promise<true> {
  try {
    await fn();
    return true;
  } catch (e) {
    const name = (e as { name?: string }).name ?? "";
    if (name === "DryRunOperation") return true;
    if (name === "UnauthorizedOperation" || name === "AccessDenied") {
      throw new Error("Not permitted by IAM. Turn on the action policy: update the CloudFormation stack with EnableActions = true.");
    }
    throw e;
  }
}

function audit(req: ActionRequest, result: ActionResult) {
  const entry = { at: new Date().toISOString(), kind: req.kind, account: req.account, region: req.region, resourceId: req.resourceId, dryRunOnly: req.dryRunOnly, ok: result.ok, message: req.actor ? `${result.message} (by ${req.actor.email})` : result.message, by: req.actor?.email };
  console.log(JSON.stringify({ audit: "finops-action", ...entry }));
  return entry;
}

export async function runAction(req: ActionRequest): Promise<ActionResult> {
  const result = await runInner(req).catch((e) => ({ ok: false, dryRun: req.dryRunOnly, message: errText(e) }));
  const entry = audit(req, result);
  if (!req.dryRunOnly) await logActivity({ ...entry, type: "action" }).catch(() => {});
  if (result.ok && !req.dryRunOnly) clearCache();
  return result;
}

async function runInner(req: ActionRequest): Promise<ActionResult> {
  const st = actionsStatus(req.actor?.role);
  if (!st.enabled) return { ok: false, dryRun: true, message: st.reason };
  if (st.login) {
    if (!req.trusted && !(req.actor && (req.actor.role === "admin" || req.actor.role === "operator"))) return { ok: false, dryRun: true, message: "Sign in as an Admin or Operator to run actions." };
  } else if (!passwordOk(req.password)) return { ok: false, dryRun: true, message: "Wrong actions password." };
  if (!(req.kind in ID) || !ID[req.kind].test(req.resourceId)) return { ok: false, dryRun: true, message: "Unknown action or resource ID." };
  if (req.kind === "tagResource") req.region = req.resourceId.split(":")[3] || "us-east-1";
  if (req.kind === "createBudget") req.region = "us-east-1";
  if (!/^[a-z]{2}(-gov)?-[a-z]+-\d$/.test(req.region)) return { ok: false, dryRun: true, message: "Invalid region." };
  if (req.kind === "tagResource" && req.resourceId.split(":")[4] !== req.account) return { ok: false, dryRun: true, message: "The resource is not in that account." };
  if (req.kind === "createBudget" && req.resourceId !== req.account) return { ok: false, dryRun: true, message: "A budget is created in its own account." };
  if (!(await scanAccounts()).includes(req.account)) return { ok: false, dryRun: true, message: "Account is not one this app manages." };
  if (!req.dryRunOnly && req.confirm.trim() !== CONFIRM[req.kind]) {
    return { ok: false, dryRun: true, message: `Type ${CONFIRM[req.kind]} to confirm.` };
  }
  const ec2 = await clientFor(EC2Client, req.account, req.region);
  const id = req.resourceId;
  const dr = req.dryRunOnly;

  switch (req.kind) {
    case "deleteVolume": {
      const v = (await ec2.send(new DescribeVolumesCommand({ VolumeIds: [id] }))).Volumes?.[0];
      if (!v) return { ok: false, dryRun: dr, message: `${id} not found.` };
      if (v.State !== "available") return { ok: false, dryRun: dr, message: `${id} is ${v.State}, not unattached. Nothing done.` };
      const snaps = (await ec2.send(new DescribeSnapshotsCommand({ OwnerIds: ["self"], Filters: [{ Name: "tag:FinOpsBackupOf", Values: [id] }] }))).Snapshots ?? [];
      const done = snaps.find((s) => s.State === "completed");
      const pending = snaps.find((s) => s.State === "pending");
      if (done) {
        await dry(() => ec2.send(new DeleteVolumeCommand({ VolumeId: id, DryRun: true })));
        if (dr) return { ok: true, dryRun: true, message: `Dry run passed: ${id} can be deleted. Backup ${done.SnapshotId} is complete.` };
        await ec2.send(new DeleteVolumeCommand({ VolumeId: id }));
        return { ok: true, dryRun: false, message: `Deleted ${id}. Backup snapshot ${done.SnapshotId} is kept; restore from it if needed.` };
      }
      if (pending) return { ok: false, dryRun: dr, message: `Backup snapshot ${pending.SnapshotId} is still being created (${pending.Progress ?? "0%"}). Run delete again when it completes.` };
      await dry(() => ec2.send(new CreateSnapshotCommand({ VolumeId: id, DryRun: true })));
      await dry(() => ec2.send(new DeleteVolumeCommand({ VolumeId: id, DryRun: true })));
      if (dr) return { ok: true, dryRun: true, message: `Dry run passed: a backup snapshot of ${id} will be taken first, then the volume can be deleted.` };
      const s = await ec2.send(new CreateSnapshotCommand({
        VolumeId: id, Description: `FinOps Hub backup of ${id} before deletion`,
        TagSpecifications: [{ ResourceType: "snapshot", Tags: [{ Key: "FinOpsBackupOf", Value: id }, { Key: "Name", Value: `backup-${id}` }] }],
      }));
      return { ok: true, dryRun: false, message: `Backup snapshot ${s.SnapshotId} started. The volume is NOT deleted yet: run Delete again once the snapshot completes (usually a few minutes).` };
    }
    case "releaseAddress": {
      await dry(() => ec2.send(new ReleaseAddressCommand({ AllocationId: id, DryRun: true })));
      if (dr) return { ok: true, dryRun: true, message: `Dry run passed: ${id} can be released. The public IP address cannot be recovered afterwards.` };
      await ec2.send(new ReleaseAddressCommand({ AllocationId: id }));
      return { ok: true, dryRun: false, message: `Released ${id}.` };
    }
    case "deleteSnapshot": {
      await dry(() => ec2.send(new DeleteSnapshotCommand({ SnapshotId: id, DryRun: true })));
      if (dr) return { ok: true, dryRun: true, message: `Dry run passed: ${id} can be deleted. This cannot be undone.` };
      await ec2.send(new DeleteSnapshotCommand({ SnapshotId: id }));
      return { ok: true, dryRun: false, message: `Deleted ${id}.` };
    }
    case "modifyVolumeGp3": {
      const v = (await ec2.send(new DescribeVolumesCommand({ VolumeIds: [id] }))).Volumes?.[0];
      if (!v) return { ok: false, dryRun: dr, message: `${id} not found.` };
      if (v.VolumeType !== "gp2") return { ok: false, dryRun: dr, message: `${id} is ${v.VolumeType}, not gp2. Nothing done.` };
      const plan = gp3Plan(v.Size ?? 0);
      const cmd = (DryRun: boolean) => new ModifyVolumeCommand({ VolumeId: id, VolumeType: "gp3", Iops: plan.iops, Throughput: plan.throughput, DryRun });
      await dry(() => ec2.send(cmd(true)));
      const what = `${id} (${v.Size} GiB) gp2 → gp3 at ${plan.iops} IOPS and ${plan.throughput} MiB/s, about $${plan.saving.toFixed(2)}/month less. No downtime; the change cannot be reversed for 6 hours.`;
      if (dr) return { ok: true, dryRun: true, message: `Dry run passed: ${what}` };
      await ec2.send(cmd(false));
      return { ok: true, dryRun: false, message: `Modifying ${what}` };
    }
    case "tagResource": {
      if (!TAGGABLE.test(id)) return { ok: false, dryRun: dr, message: "This resource type is not tagged from here (S3 and some services replace the whole tag set). Tag it in the AWS console." };
      let wanted: Record<string, string>;
      try { wanted = JSON.parse(req.params?.tags ?? "{}"); } catch { return { ok: false, dryRun: dr, message: "Tags must be JSON." }; }
      const allowed = new Map([...config.mandatoryTags, config.scheduleTag].map((k) => [k.toLowerCase(), k]));
      const tags: Record<string, string> = {};
      for (const [k, v] of Object.entries(wanted)) {
        const key = allowed.get(k.toLowerCase());
        if (!key) return { ok: false, dryRun: dr, message: `${k} is not a mandatory tag (${[...config.mandatoryTags, config.scheduleTag].join(", ")}).` };
        if (typeof v !== "string" || !TAG_VALUE.test(v.trim())) return { ok: false, dryRun: dr, message: `Value for ${key} must be 1-128 letters, digits, spaces or . : / = + - @ _` };
        tags[key] = v.trim();
      }
      const api = await clientFor(ResourceGroupsTaggingAPIClient, req.account, req.region);
      const cur = (await api.send(new GetResourcesCommand({ ResourceARNList: [id] }))).ResourceTagMappingList?.[0]?.Tags ?? [];
      const has = new Set(cur.map((t) => (t.Key ?? "").toLowerCase()));
      const add = Object.fromEntries(Object.entries(tags).filter(([k]) => !has.has(k.toLowerCase())));
      if (!Object.keys(add).length) return { ok: false, dryRun: dr, message: "Nothing to add: those tags are already set (existing tags are never overwritten)." };
      const list = Object.entries(add).map(([k, v]) => `${k}=${v}`).join(", ");
      if (dr) return { ok: true, dryRun: true, message: `Dry run: will add ${list} to ${id}. Existing tags are kept.` };
      const r = await api.send(new TagResourcesCommand({ ResourceARNList: [id], Tags: add }));
      const failed = Object.values(r.FailedResourcesMap ?? {})[0];
      if (failed) return { ok: false, dryRun: false, message: `AWS refused: ${failed.ErrorCode ?? ""} ${failed.ErrorMessage ?? ""}`.trim() + (/denied|authoriz/i.test(failed.ErrorMessage ?? "") ? " Update the stack with EnableActions = true." : "") };
      return { ok: true, dryRun: false, message: `Added ${list} to ${id}.` };
    }
    case "createBudget": {
      const amount = Number(req.params?.amount);
      const email = (req.params?.email ?? "").trim();
      if (!Number.isFinite(amount) || amount < 1 || amount > 10_000_000) return { ok: false, dryRun: dr, message: "Enter a monthly amount between $1 and $10,000,000." };
      if (!EMAIL.test(email)) return { ok: false, dryRun: dr, message: "Enter one valid email address for the alerts." };
      const budgets = await clientFor(BudgetsClient, req.account, "us-east-1");
      let exists = false;
      try {
        exists = ((await budgets.send(new DescribeBudgetsCommand({ AccountId: req.account }))).Budgets ?? []).some((b) => b.BudgetName === BUDGET_NAME);
      } catch (e) {
        if (/AccessDenied|not authorized/i.test(errText(e))) throw new Error("Not permitted by IAM. Update the stack in that account to the latest template.");
        throw e;
      }
      if (exists) return { ok: false, dryRun: dr, message: `${BUDGET_NAME} already exists in ${req.account}. Change it in the AWS Billing console.` };
      const what = `a monthly cost budget of $${amount.toLocaleString("en-US")} in ${req.account}, emailing ${email} at 80% of actual and 100% of forecast spend`;
      if (dr) return { ok: true, dryRun: true, message: `Dry run: will create ${what}.` };
      const sub = [{ SubscriptionType: "EMAIL" as const, Address: email }];
      try {
        await budgets.send(new CreateBudgetCommand({
          AccountId: req.account,
          Budget: { BudgetName: BUDGET_NAME, BudgetType: "COST", TimeUnit: "MONTHLY", BudgetLimit: { Amount: amount.toFixed(2), Unit: "USD" } },
          NotificationsWithSubscribers: [
            { Notification: { NotificationType: "ACTUAL", ComparisonOperator: "GREATER_THAN", Threshold: 80, ThresholdType: "PERCENTAGE" }, Subscribers: sub },
            { Notification: { NotificationType: "FORECASTED", ComparisonOperator: "GREATER_THAN", Threshold: 100, ThresholdType: "PERCENTAGE" }, Subscribers: sub },
          ],
        }));
      } catch (e) {
        if (/AccessDenied|not authorized/i.test(errText(e))) throw new Error("Not permitted by IAM. Update the stack with EnableActions = true.");
        throw e;
      }
      return { ok: true, dryRun: false, message: `Created ${what}. AWS sends a confirmation to the address.` };
    }
    case "stopInstance":
    case "startInstance": {
      const inst = (await ec2.send(new DescribeInstancesCommand({ InstanceIds: [id] }))).Reservations?.[0]?.Instances?.[0];
      const env = (inst?.Tags ?? []).find((t) => (t.Key ?? "").toLowerCase() === config.environmentTag.toLowerCase())?.Value ?? "";
      if (!config.nonProdValues.includes(env.toLowerCase())) {
        return { ok: false, dryRun: dr, message: `${id} is not tagged ${config.environmentTag} = a non-production value (${config.nonProdValues.join(", ")}). Only non-production instances can be stopped or started here.` };
      }
      const stop = req.kind === "stopInstance";
      await dry(() => ec2.send(stop ? new StopInstancesCommand({ InstanceIds: [id], DryRun: true }) : new StartInstancesCommand({ InstanceIds: [id], DryRun: true })));
      if (dr) return { ok: true, dryRun: true, message: `Dry run passed: ${id} (${env}) can be ${stop ? "stopped" : "started"}.` };
      await ec2.send(stop ? new StopInstancesCommand({ InstanceIds: [id] }) : new StartInstancesCommand({ InstanceIds: [id] }));
      return { ok: true, dryRun: false, message: `${stop ? "Stopping" : "Starting"} ${id}.` };
    }
  }
  return { ok: false, dryRun: true, message: "Unknown action." };
}

/** Scheduled stop/start of non-production instances tagged Schedule = office-hours. */
export async function runSchedule(mode: "stop" | "start", given: string, dryRunOnly: boolean) {
  if (!config.actionsEnabledInConfig) return { ok: false, results: [], message: actionsStatus().reason };
  if (!passwordOk(given)) return { ok: false, results: [], message: "Wrong actions password (the scheduler always uses FINOPS_ACTIONS_PASSWORD)." };
  const { items } = await nonProdInstances({ force: true });
  const targets = items.filter((i) => i.scheduled && (mode === "stop" ? i.state === "running" : i.state === "stopped"));
  const results: { instanceId: string; region: string; account: string; ok: boolean; message: string }[] = [];
  for (const t of targets) {
    const r = await runAction({
      kind: mode === "stop" ? "stopInstance" : "startInstance", account: t.account, region: t.region, resourceId: t.instanceId,
      password: given, confirm: mode === "stop" ? "STOP" : "START", dryRunOnly, trusted: true, actor: { email: "scheduler (GitHub)", role: "operator" },
    });
    results.push({ instanceId: t.instanceId, region: t.region, account: t.account, ok: r.ok, message: r.message });
  }
  return { ok: results.every((r) => r.ok), results, message: `${targets.length} instance(s) to ${mode}.` };
}
