import { getSession, changeOwnPassword } from "@/lib/auth";

export const dynamic = "force-dynamic";

// POST { current, next }
export async function POST(request: Request) {
  const s = await getSession();
  if (!s) return Response.json({ ok: false, message: "Sign in first." }, { status: 401 });
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return Response.json({ ok: false, message: "Send JSON." }, { status: 415 });
  let body: { current?: string; next?: string };
  try { body = await request.json(); } catch { return Response.json({ ok: false, message: "Invalid JSON." }, { status: 400 }); }
  const r = await changeOwnPassword(s, String(body.current ?? ""), String(body.next ?? "").slice(0, 200));
  return Response.json(r, { status: r.ok ? 200 : 400, headers: { "cache-control": "no-store" } });
}
