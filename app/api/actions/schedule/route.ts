import { runSchedule } from "@/lib/actions";

export const dynamic = "force-dynamic";

// Called by the "Non-prod schedule" GitHub workflow.
// POST { mode: "stop" | "start", dryRunOnly?: boolean } with header  x-finops-actions-password: <FINOPS_ACTIONS_PASSWORD>
export async function POST(request: Request) {
  let body: { mode?: string; dryRunOnly?: boolean } = {};
  try { body = await request.json(); } catch { /* empty body */ }
  if (body.mode !== "stop" && body.mode !== "start") return Response.json({ ok: false, message: 'mode must be "stop" or "start".' }, { status: 400 });
  const r = await runSchedule(body.mode, request.headers.get("x-finops-actions-password") ?? "", body.dryRunOnly === true);
  return Response.json(r, { status: r.ok ? 200 : 400, headers: { "cache-control": "no-store" } });
}
