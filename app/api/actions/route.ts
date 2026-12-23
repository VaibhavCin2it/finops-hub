import { runAction, type ActionRequest } from "@/lib/actions";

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
  const r = await runAction({
    kind: body.kind as ActionRequest["kind"], account: String(body.account ?? ""), region: String(body.region ?? ""),
    resourceId: String(body.resourceId ?? ""), password: String(body.password ?? ""), confirm: String(body.confirm ?? ""),
    dryRunOnly: body.dryRunOnly !== false,
  });
  return Response.json(r, { status: r.ok ? 200 : 400, headers: { "cache-control": "no-store" } });
}
