import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, loginEnabled, verifySession } from "./lib/session-core";

/**
 * Access control in front of every page and API.
 *
 * Sign-in mode (FINOPS_ADMIN_EMAIL + FINOPS_ADMIN_PASSWORD set in Amplify): every page needs a signed-in user;
 * /admin and /api/admin need the admin role. GitHub workflows keep working on /api/* with HTTP Basic and
 * FINOPS_DASHBOARD_PASSWORD (machine access, read-only apart from the scheduler, which has its own password).
 *
 * Without sign-in configured: the older optional FINOPS_DASHBOARD_PASSWORD prompt, or a public dashboard.
 */
/** Read environment variables at request time (a direct process.env.X can be fixed at build time). */
const env = (k: string): string | undefined => {
  const e = Reflect.get(globalThis, "process")?.env as Record<string, string | undefined> | undefined;
  return e ? Reflect.get(e, k) : undefined;
};

const PUBLIC = [/^\/login$/, /^\/api\/auth\/login$/, /^\/api\/auth\/logout$/, /^\/favicon\.ico$/, /^\/icon/, /^\/robots\.txt$/];

/** HTTP Basic with FINOPS_DASHBOARD_PASSWORD (any user name), for scripts and GitHub workflows. */
function basicOk(authorization: string | null, pw: string | undefined): boolean {
  if (!pw || !authorization || !authorization.startsWith("Basic ")) return false;
  let decoded = "";
  try { decoded = atob(authorization.slice(6).trim()); } catch { return false; }
  const given = decoded.slice(decoded.indexOf(":") + 1);
  if (given.length !== pw.length) return false;
  let diff = 0;
  for (let i = 0; i < pw.length; i++) diff |= given.charCodeAt(i) ^ pw.charCodeAt(i);
  return diff === 0;
}

function passwordPrompt() {
  return NextResponse.json({ ok: false, message: "Password required" }, { status: 401, headers: { "WWW-Authenticate": 'Basic realm="FinOps Hub", charset="UTF-8"' } });
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;

  const dashPw = env("FINOPS_DASHBOARD_PASSWORD");
  const auth = request.headers.get("authorization");
  const vars = { FINOPS_ADMIN_EMAIL: env("FINOPS_ADMIN_EMAIL"), FINOPS_ADMIN_PASSWORD: env("FINOPS_ADMIN_PASSWORD"), FINOPS_SESSION_SECRET: env("FINOPS_SESSION_SECRET") };
  const login = loginEnabled(vars);
  if (!login) return dashPw && !basicOk(auth, dashPw) ? passwordPrompt() : NextResponse.next();

  if (PUBLIC.some((re) => re.test(path))) return NextResponse.next();
  const isApi = path.startsWith("/api/");
  const adminOnly = path === "/admin" || path.startsWith("/admin/") || path.startsWith("/api/admin");

  if (isApi && !adminOnly && basicOk(auth, dashPw)) return NextResponse.next();

  const s = await verifySession(request.cookies.get(COOKIE)?.value, vars);
  if (!s) {
    if (isApi) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
    const url = new URL("/login", request.url);
    if (path !== "/") url.searchParams.set("next", path + request.nextUrl.search);
    return NextResponse.redirect(url);
  }
  if (adminOnly && s.r !== "admin") {
    if (isApi) return NextResponse.json({ ok: false, message: "Admins only." }, { status: 403 });
    return NextResponse.redirect(new URL("/?denied=admin", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico).*)" };
