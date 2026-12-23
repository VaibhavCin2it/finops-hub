import { readState, saveStatuses, storeStatus, type StatusChange } from "@/lib/state";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (new URL(request.url).searchParams.get("demo") === "1") {
    return Response.json({ store: { shared: false, writable: false, reason: "Demo data: changes stay in this browser." }, state: { items: {}, activity: [] } });
  }
  const [store, state] = await Promise.all([storeStatus(), readState().catch(() => ({ items: {}, activity: [] }))]);
  return Response.json({ store, state }, { headers: { "cache-control": "no-store" } });
}

// POST { changes: [{ id, status, owner?, note?, savings?, title? }], password, by? }
export async function POST(request: Request) {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return Response.json({ ok: false, message: "Send JSON." }, { status: 415 });
  let body: { changes?: StatusChange[]; password?: string; by?: string };
  try { body = await request.json(); } catch { return Response.json({ ok: false, message: "Invalid JSON." }, { status: 400 }); }
  const s = await getSession();
  const r = await saveStatuses(Array.isArray(body.changes) ? body.changes : [], String(body.password ?? ""), body.by, s);
  return Response.json(r, { status: r.ok ? 200 : 400, headers: { "cache-control": "no-store" } });
}
