import { login, sessionCookie } from "@/lib/auth";

export const dynamic = "force-dynamic";

// POST { email, password }
export async function POST(request: Request) {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return Response.json({ ok: false, message: "Send JSON." }, { status: 415 });
  let body: { email?: string; password?: string };
  try { body = await request.json(); } catch { return Response.json({ ok: false, message: "Invalid JSON." }, { status: 400 }); }
  const r = await login(String(body.email ?? "").slice(0, 254), String(body.password ?? "").slice(0, 200));
  const headers = new Headers({ "cache-control": "no-store" });
  if (r.ok && r.token) headers.append("set-cookie", sessionCookie(r.token));
  return Response.json({ ok: r.ok, message: r.message, mustChange: r.mustChange }, { status: r.ok ? 200 : 401, headers });
}
