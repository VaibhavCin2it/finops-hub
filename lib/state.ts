import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { S3Client, GetObjectCommand, PutObjectCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { clientFor, hubAccount, errText } from "./aws";
import { memo } from "./cache";
import { loginEnabled } from "./session-core";

/**
 * Shared Action Center state (status, owner and note per opportunity, plus an activity log), kept as one small
 * JSON object in the hub account's bucket finops-hub-state-<account> (created by the hub stack). No database.
 */
export type Status = "open" | "in_progress" | "done" | "dismissed";
export type ItemState = { status: Status; owner?: string; note?: string; savings?: number; title?: string; updatedAt: string; by?: string };
export type Activity = { at: string; by?: string; type: "action" | "status"; kind?: string; account?: string; region?: string; resourceId?: string; ok?: boolean; dryRunOnly?: boolean; message: string };
export type State = { items: Record<string, ItemState>; activity: Activity[] };
export type StoreStatus = { shared: boolean; writable: boolean; reason: string; bucket?: string };

const KEY = "action-center/state.json";
const STATUSES: Status[] = ["open", "in_progress", "done", "dismissed"];
const empty = (): State => ({ items: {}, activity: [] });
const editorPassword = () => process.env.FINOPS_ACTIONS_PASSWORD ?? "";

async function bucket() {
  return `finops-hub-state-${await hubAccount()}`;
}
async function s3() {
  return clientFor(S3Client, await hubAccount(), "us-east-1");
}

/** Is the shared store there, and may this app write to it? (cached 10 minutes) */
export function storeStatus(force = false): Promise<StoreStatus> {
  return memo("state-store", 10 * 60_000, async () => {
    const login = loginEnabled();
    const writable = login || editorPassword().length >= 12;
    try {
      const b = await bucket();
      await (await s3()).send(new HeadBucketCommand({ Bucket: b }));
      return { shared: true, writable, bucket: b, reason: login ? "Changes are saved for everyone; Admins and Operators can change status." : writable ? "Changes are saved for everyone and need the actions password." : "Set FINOPS_ACTIONS_PASSWORD in Amplify to allow changes; until then changes stay in this browser." };
    } catch (e) {
      const msg = errText(e);
      return { shared: false, writable: false, reason: /NotFound|NoSuchBucket|404|Forbidden|AccessDenied|403/i.test(msg) ? "Changes stay in this browser. Update the hub stack to the latest template (it adds the shared state bucket) to share them with your team." : `Changes stay in this browser (${msg}).` };
    }
  }, force);
}

async function load(): Promise<{ state: State; etag?: string }> {
  try {
    const r = await (await s3()).send(new GetObjectCommand({ Bucket: await bucket(), Key: KEY }));
    const text = await r.Body!.transformToString();
    const j = JSON.parse(text) as Partial<State>;
    return { state: { items: j.items ?? {}, activity: Array.isArray(j.activity) ? j.activity : [] }, etag: r.ETag };
  } catch (e) {
    if (/NoSuchKey|NotFound|404/.test(errText(e))) return { state: empty() };
    throw e;
  }
}

/** Read-modify-write with an S3 conditional put, so two people saving at once do not lose each other's change. */
async function update(fn: (s: State) => void) {
  const client = await s3();
  const Bucket = await bucket();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { state, etag } = await load();
    fn(state);
    state.activity = state.activity.slice(-300);
    const keys = Object.keys(state.items);
    if (keys.length > 5000) for (const k of keys.slice(0, keys.length - 5000)) delete state.items[k];
    try {
      await client.send(new PutObjectCommand({
        Bucket, Key: KEY, Body: JSON.stringify(state), ContentType: "application/json",
        ...(etag ? { IfMatch: etag } : { IfNoneMatch: "*" }),
      }));
      return state;
    } catch (e) {
      if (/PreconditionFailed|412|ConditionalRequestConflict|409/.test(errText(e)) && attempt < 2) continue;
      throw e;
    }
  }
  throw new Error("Could not save: too many simultaneous changes. Try again.");
}

export async function readState(): Promise<State> {
  const st = await storeStatus();
  if (!st.shared) return empty();
  return (await load()).state;
}

function passwordOk(given: string) {
  const pw = editorPassword();
  if (pw.length < 12) return false;
  return timingSafeEqual(createHash("sha256").update(given).digest(), createHash("sha256").update(pw).digest());
}

export type StatusChange = { id: string; status: Status; owner?: string; note?: string; savings?: number; title?: string };

/** Save status changes (Action Center). Needs the shared store and the actions password. */
export async function saveStatuses(changes: StatusChange[], given: string, by?: string, actor?: { email: string; role: string } | null): Promise<{ ok: boolean; message: string; state?: State }> {
  const st = await storeStatus();
  if (!st.shared) return { ok: false, message: st.reason };
  if (!st.writable) return { ok: false, message: st.reason };
  if (loginEnabled()) {
    if (!actor || (actor.role !== "admin" && actor.role !== "operator")) return { ok: false, message: "Your role is read-only. Ask an admin for the Operator role." };
    by = actor.email;
  } else if (!passwordOk(given)) return { ok: false, message: "Wrong actions password." };
  const clean = changes.slice(0, 500).filter((c) => /^[\w:./@+=,-]{1,300}$/.test(c.id) && STATUSES.includes(c.status));
  if (!clean.length) return { ok: false, message: "Nothing to save." };
  const at = new Date().toISOString();
  const who = (by ?? "").replace(/[^\w .@-]/g, "").slice(0, 60) || undefined;
  const state = await update((s) => {
    for (const c of clean) {
      const prev = s.items[c.id];
      s.items[c.id] = {
        status: c.status, owner: (c.owner ?? prev?.owner ?? "").replace(/[<>]/g, "").slice(0, 80) || undefined,
        note: (c.note ?? prev?.note ?? "").replace(/[<>]/g, "").slice(0, 500) || undefined,
        savings: Number.isFinite(c.savings) ? Math.max(0, Math.min(1e7, Number(c.savings))) : prev?.savings,
        title: (c.title ?? prev?.title ?? "").replace(/[<>]/g, "").slice(0, 200) || undefined,
        updatedAt: at, by: who,
      };
    }
    const label = clean.length === 1 ? (clean[0].title ?? clean[0].id) : `${clean.length} items`;
    s.activity.push({ at, type: "status", message: `${label} → ${clean[0].status.replace("_", " ")}${who ? ` (${who})` : ""}` });
  });
  return { ok: true, message: `Saved ${clean.length} change(s).`, state };
}

/** Add an executed action to the activity log (best effort; ignored when the store is not set up). */
export async function logActivity(a: Omit<Activity, "type"> & { type?: Activity["type"] }) {
  const st = await storeStatus();
  if (!st.shared) return;
  await update((s) => { s.activity.push({ ...a, type: a.type ?? "action" }); });
}
