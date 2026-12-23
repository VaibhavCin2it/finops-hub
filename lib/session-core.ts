/**
 * Signed session tokens, shared by the request proxy and the server code. Web Crypto only (works in any runtime).
 * Token = base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload, secret)).
 */
export type Role = "admin" | "operator" | "viewer";
export type SessionPayload = { e: string; n?: string; r: Role; x: number };

export const COOKIE = "finops_session";
export const SESSION_HOURS = 8;
export const ROLES: Role[] = ["admin", "operator", "viewer"];

const enc = new TextEncoder();
const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s: string) => {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  return new Uint8Array([...bin].map((c) => c.charCodeAt(0)));
};

/** Sign-in is on when the first admin is configured in the Amplify environment variables. */
export function loginEnabled(env: Record<string, string | undefined> = process.env) {
  return !!(env.FINOPS_ADMIN_EMAIL && (env.FINOPS_ADMIN_PASSWORD ?? "").length >= 12);
}

async function secretKey(env: Record<string, string | undefined> = process.env) {
  const base = env.FINOPS_SESSION_SECRET || `finops-hub-session|${env.FINOPS_ADMIN_EMAIL ?? ""}|${env.FINOPS_ADMIN_PASSWORD ?? ""}`;
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(base));
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signSession(p: Omit<SessionPayload, "x">, hours = SESSION_HOURS): Promise<string> {
  const payload: SessionPayload = { ...p, x: Date.now() + hours * 3600_000 };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await secretKey(), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export async function verifySession(token: string | undefined, env: Record<string, string | undefined> = process.env): Promise<SessionPayload | null> {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  try {
    const ok = await crypto.subtle.verify("HMAC", await secretKey(env), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body))) as SessionPayload;
    if (!p.e || !ROLES.includes(p.r) || !(p.x > Date.now())) return null;
    return p;
  } catch {
    return null;
  }
}
