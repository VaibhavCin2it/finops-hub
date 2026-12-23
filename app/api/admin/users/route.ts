import { getSession, can, listUsers, createUser, updateUser, deleteUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function admin() {
  const s = await getSession();
  return can.admin(s) ? s : null;
}
const deny = () => Response.json({ ok: false, message: "Admins only." }, { status: 403 });
async function json(request: Request) {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return null;
  try { return (await request.json()) as Record<string, unknown>; } catch { return null; }
}

export async function GET() {
  if (!(await admin())) return deny();
  return Response.json({ ok: true, users: await listUsers() }, { headers: { "cache-control": "no-store" } });
}

// POST { email, name, role, password }  create
export async function POST(request: Request) {
  const s = await admin(); if (!s) return deny();
  const b = await json(request); if (!b) return Response.json({ ok: false, message: "Send JSON." }, { status: 400 });
  const r = await createUser(s, { email: String(b.email ?? ""), name: String(b.name ?? ""), role: String(b.role ?? ""), password: String(b.password ?? "").slice(0, 200) });
  return Response.json(r, { status: r.ok ? 200 : 400 });
}

// PATCH { email, role?, disabled?, password?, name? }
export async function PATCH(request: Request) {
  const s = await admin(); if (!s) return deny();
  const b = await json(request); if (!b) return Response.json({ ok: false, message: "Send JSON." }, { status: 400 });
  const r = await updateUser(s, String(b.email ?? ""), {
    role: b.role === undefined ? undefined : String(b.role),
    disabled: typeof b.disabled === "boolean" ? b.disabled : undefined,
    password: b.password === undefined ? undefined : String(b.password).slice(0, 200),
    name: b.name === undefined ? undefined : String(b.name),
  });
  return Response.json(r, { status: r.ok ? 200 : 400 });
}

// DELETE { email }
export async function DELETE(request: Request) {
  const s = await admin(); if (!s) return deny();
  const b = await json(request); if (!b) return Response.json({ ok: false, message: "Send JSON." }, { status: 400 });
  const r = await deleteUser(s, String(b.email ?? ""));
  return Response.json(r, { status: r.ok ? 200 : 400 });
}
