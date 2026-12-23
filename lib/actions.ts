import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  EC2Client, DescribeVolumesCommand, DescribeSnapshotsCommand, CreateSnapshotCommand, DeleteVolumeCommand,
  ReleaseAddressCommand, DeleteSnapshotCommand, DescribeInstancesCommand, StopInstancesCommand, StartInstancesCommand,
} from "@aws-sdk/client-ec2";
import { config } from "./config";
import { clientFor, scanAccounts, errText } from "./aws";
import { clearCache } from "./cache";
import { nonProdInstances } from "./optimize";
import type { ActionKind } from "./optimize";

const password = () => process.env.FINOPS_ACTIONS_PASSWORD ?? "";

export function actionsStatus(): { enabled: boolean; reason: string } {
  if (!config.actionsEnabledInConfig) return { enabled: false, reason: 'Actions are off. Set "actions": { "enabled": true } in finops.config.json.' };
  if (password().length < 12) return { enabled: false, reason: "Actions need an actions password: set FINOPS_ACTIONS_PASSWORD (12+ characters) in the Amplify environment variables and redeploy." };
  return { enabled: true, reason: "Actions are on. Each one runs as an EC2 dry run first, and needs the actions password and a typed confirmation." };
}

function passwordOk(given: string) {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(password()).digest();
  return password().length >= 12 && timingSafeEqual(a, b);
}

export const CONFIRM: Record<ActionKind, string> = {
  deleteVolume: "DELETE", deleteSnapshot: "DELETE", releaseAddress: "DELETE", stopInstance: "STOP", startInstance: "START",
};
const ID: Record<ActionKind, RegExp> = {
  deleteVolume: /^vol-[0-9a-f]{8,17}$/, deleteSnapshot: /^snap-[0-9a-f]{8,17}$/, releaseAddress: /^eipalloc-[0-9a-f]{8,17}$/,
  stopInstance: /^i-[0-9a-f]{8,17}$/, startInstance: /^i-[0-9a-f]{8,17}$/,
};

export type ActionRequest = { kind: ActionKind; account: string; region: string; resourceId: string; password: string; confirm: string; dryRunOnly: boolean };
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
  console.log(JSON.stringify({ audit: "finops-action", at: new Date().toISOString(), kind: req.kind, account: req.account, region: req.region, resourceId: req.resourceId, dryRunOnly: req.dryRunOnly, ok: result.ok, message: result.message }));
}

export async function runAction(req: ActionRequest): Promise<ActionResult> {
  const result = await runInner(req).catch((e) => ({ ok: false, dryRun: req.dryRunOnly, message: errText(e) }));
  audit(req, result);
  if (result.ok && !req.dryRunOnly) clearCache();
  return result;
}

async function runInner(req: ActionRequest): Promise<ActionResult> {
  const st = actionsStatus();
  if (!st.enabled) return { ok: false, dryRun: true, message: st.reason };
  if (!passwordOk(req.password)) return { ok: false, dryRun: true, message: "Wrong actions password." };
  if (!(req.kind in ID) || !ID[req.kind].test(req.resourceId)) return { ok: false, dryRun: true, message: "Unknown action or resource ID." };
  if (!/^[a-z]{2}(-gov)?-[a-z]+-\d$/.test(req.region)) return { ok: false, dryRun: true, message: "Invalid region." };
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
}

/** Scheduled stop/start of non-production instances tagged Schedule = office-hours. */
export async function runSchedule(mode: "stop" | "start", given: string, dryRunOnly: boolean) {
  const st = actionsStatus();
  if (!st.enabled) return { ok: false, results: [], message: st.reason };
  if (!passwordOk(given)) return { ok: false, results: [], message: "Wrong actions password." };
  const { items } = await nonProdInstances({ force: true });
  const targets = items.filter((i) => i.scheduled && (mode === "stop" ? i.state === "running" : i.state === "stopped"));
  const results: { instanceId: string; region: string; account: string; ok: boolean; message: string }[] = [];
  for (const t of targets) {
    const r = await runAction({
      kind: mode === "stop" ? "stopInstance" : "startInstance", account: t.account, region: t.region, resourceId: t.instanceId,
      password: given, confirm: mode === "stop" ? "STOP" : "START", dryRunOnly,
    });
    results.push({ instanceId: t.instanceId, region: t.region, account: t.account, ok: r.ok, message: r.message });
  }
  return { ok: results.every((r) => r.ok), results, message: `${targets.length} instance(s) to ${mode}.` };
}
