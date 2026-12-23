import { runAction, type ActionRequest } from "@/lib/actions";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

// POST { kind, account, region, resourceId, password, confirm, dryRunOnly }
export async function POST(request: Request) {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    return Response.json({ ok: false, message: "Send JSON." }, { status: 415 });
  }
  let body: Partial<ActionRequest>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, message: "Invalid JSON." }, { status: 400 });
  }
  const s = await getSession();
  const r = await runAction({
    actor: s ? { email: s.email, role: s.role } : undefined,
    kind: body.kind as ActionRequest["kind"], account: String(body.account ?? ""), region: String(body.region ?? ""),
    resourceId: String(body.resourceId ?? ""), password: String(body.password ?? ""), confirm: String(body.confirm ?? ""),
    dryRunOnly: body.dryRunOnly !== false,
    params: body.params && typeof body.params === "object" ? Object.fromEntries(Object.entries(body.params).slice(0, 10).map(([k, v]) => [String(k).slice(0, 64), String(v).slice(0, 2000)])) : undefined,
  });
  return Response.json(r, { status: r.ok ? 200 : 400, headers: { "cache-control": "no-store" } });
}
