import "server-only";
import { scryptSync, randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { cookies } from "next/headers";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { clientFor, hubAccount, errText } from "./aws";
import { memo, clearKey } from "./cache";
import { COOKIE, ROLES, loginEnabled, signSession, verifySession, SESSION_HOURS, type Role } from "./session-core";

/**
 * Users and roles. The first admin comes from the Amplify environment variables FINOPS_ADMIN_EMAIL and
 * FINOPS_ADMIN_PASSWORD; every other user is created by an admin in the app and kept, with a scrypt password
 * hash, in the hub's state bucket (finops-hub-state-<account>/action-center/auth/users.json). No database.
 *
 *   admin     everything: users, onboarding, settings, actions
 *   operator  run actions and update the Action Center
 *   viewer    read only
 */
export type { Role };
export type User = {
  email: string; name: string; role: Role; disabled?: boolean; mustChange?: boolean;
  hash?: string; salt?: string; createdAt: string; createdBy?: string; lastLogin?: string; updatedAt?: string;
};
export type PublicUser = Omit<User, "hash" | "salt"> & { builtIn?: boolean };
export type Session = { email: string; name: string; role: Role };

const KEY = "action-center/auth/users.json";
const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,180}\.[a-z]{2,24}$/i;
export const MIN_PASSWORD = 10;

export { loginEnabled };
export const can = {
  admin: (s: Session | null) => s?.role === "admin",
  operate: (s: Session | null) => s?.role === "admin" || s?.role === "operator",
};

const adminEmail = () => (process.env.FINOPS_ADMIN_EMAIL ?? "").trim().toLowerCase();
const norm = (e: string) => e.trim().toLowerCase();

function hashPw(pw: string, salt = randomBytes(16).toString("hex")) {
  return { salt, hash: scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex") };
}
function samePw(pw: string, salt: string, hash: string) {
  const a = scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
function sameText(a: string, b: string) {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
}

// ---------- store ----------
async function s3() {
  return clientFor(S3Client, await hubAccount(), "us-east-1");
}
async function bucket() {
  return `finops-hub-state-${await hubAccount()}`;
}

async function loadUsers(): Promise<{ users: Record<string, User>; etag?: string }> {
  try {
    const r = await (await s3()).send(new GetObjectCommand({ Bucket: await bucket(), Key: KEY }));
    const j = JSON.parse(await r.Body!.transformToString()) as { users?: Record<string, User> };
    return { users: j.users ?? {}, etag: r.ETag };
  } catch (e) {
    if (/NoSuchKey|NotFound|404/.test(errText(e))) return { users: {} };
    throw e;
  }
}

/** Cached for 30 seconds: role changes and disabling take effect within that time. */
function usersCached(): Promise<Record<string, User>> {
  return memo("auth-users", 30_000, async () => (await loadUsers()).users);
}

async function updateUsers(fn: (u: Record<string, User>) => string | void): Promise<string | void> {
  const client = await s3();
  const Bucket = await bucket();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { users, etag } = await loadUsers();
    const err = fn(users);
    if (err) return err;
    try {
      await client.send(new PutObjectCommand({
        Bucket, Key: KEY, Body: JSON.stringify({ users }), ContentType: "application/json",
        ...(etag ? { IfMatch: etag } : { IfNoneMatch: "*" }),
      }));
      clearKey("auth-users");
      return;
    } catch (e) {
      if (/PreconditionFailed|412|ConditionalRequestConflict|409/.test(errText(e)) && attempt < 2) continue;
      throw e;
    }
  }
  return "Too many simultaneous changes. Try again.";
}

// ---------- sessions ----------
/** The signed-in user, re-checked against the user list (role changes and disabling apply at once). */
export async function getSession(): Promise<Session | null> {
  if (!loginEnabled()) return null;
  const p = await verifySession((await cookies()).get(COOKIE)?.value);
  if (!p) return null;
  if (p.e === adminEmail()) return { email: p.e, name: p.n ?? "Administrator", role: "admin" };
  try {
    const u = (await usersCached())[p.e];
    if (!u || u.disabled) return null;
    return { email: u.email, name: u.name, role: u.role };
  } catch {
    // Store unreachable: fall back to the signed role rather than locking everyone out.
    return { email: p.e, name: p.n ?? p.e, role: p.r };
  }
}

export const sessionCookie = (token: string) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}`;
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// ---------- sign-in ----------
const attempts = new Map<string, { n: number; until: number }>();

export async function login(emailIn: string, password: string): Promise<{ ok: boolean; message: string; token?: string; mustChange?: boolean }> {
  if (!loginEnabled()) return { ok: false, message: "Sign-in is not configured. Set FINOPS_ADMIN_EMAIL and FINOPS_ADMIN_PASSWORD in Amplify." };
  const email = norm(emailIn);
  const a = attempts.get(email);
  if (a && a.n >= 5 && a.until > Date.now()) return { ok: false, message: "Too many attempts. Try again in 15 minutes." };
  const fail = () => {
    const cur = attempts.get(email);
    attempts.set(email, { n: (cur && cur.until > Date.now() ? cur.n : 0) + 1, until: Date.now() + 15 * 60_000 });
    return { ok: false, message: "Wrong email or password." };
  };

  if (email === adminEmail()) {
    if (!sameText(password, process.env.FINOPS_ADMIN_PASSWORD ?? "")) return fail();
    attempts.delete(email);
    return { ok: true, message: "Signed in.", token: await signSession({ e: email, n: "Administrator", r: "admin" }) };
  }
  let users: Record<string, User>;
  try { users = (await loadUsers()).users; } catch (e) { return { ok: false, message: `User store unavailable (${errText(e)}).` }; }
  const u = users[email];
  if (!u || u.disabled || !u.hash || !u.salt || !samePw(password, u.salt, u.hash)) return fail();
  attempts.delete(email);
  await updateUsers((all) => { if (all[email]) all[email].lastLogin = new Date().toISOString(); }).catch(() => undefined);
  return { ok: true, message: "Signed in.", token: await signSession({ e: email, n: u.name, r: u.role }), mustChange: !!u.mustChange };
}

export async function changeOwnPassword(s: Session, current: string, next: string): Promise<{ ok: boolean; message: string }> {
  if (s.email === adminEmail()) return { ok: false, message: "The built-in admin's password is FINOPS_ADMIN_PASSWORD in the Amplify environment variables: change it there and redeploy." };
  if (next.length < MIN_PASSWORD) return { ok: false, message: `Use at least ${MIN_PASSWORD} characters.` };
  const err = await updateUsers((all) => {
    const u = all[s.email];
    if (!u || !u.hash || !u.salt || !samePw(current, u.salt, u.hash)) return "Current password is wrong.";
    Object.assign(u, hashPw(next), { mustChange: false, updatedAt: new Date().toISOString() });
  });
  return err ? { ok: false, message: err } : { ok: true, message: "Password changed." };
}

// ---------- user management (admin) ----------
export async function listUsers(): Promise<PublicUser[]> {
  const users = await loadUsers().then((r) => r.users);
  const list: PublicUser[] = Object.values(users).map(({ hash: _h, salt: _s, ...u }) => u);
  const admin = adminEmail();
  if (admin && !users[admin]) list.unshift({ email: admin, name: "Administrator", role: "admin", createdAt: "", builtIn: true });
  return list.sort((a, b) => (a.builtIn ? -1 : b.builtIn ? 1 : a.email.localeCompare(b.email)));
}

export async function createUser(by: Session, input: { email: string; name: string; role: string; password: string }): Promise<{ ok: boolean; message: string }> {
  const email = norm(input.email);
  if (!EMAIL.test(email)) return { ok: false, message: "Enter a valid email address." };
  if (email === adminEmail()) return { ok: false, message: "That is the built-in admin." };
  if (!ROLES.includes(input.role as Role)) return { ok: false, message: "Pick a role." };
  if (input.password.length < MIN_PASSWORD) return { ok: false, message: `Temporary password: at least ${MIN_PASSWORD} characters.` };
  const name = input.name.replace(/[<>]/g, "").trim().slice(0, 80) || email;
  const err = await updateUsers((all) => {
    if (all[email]) return "A user with that email already exists.";
    if (Object.keys(all).length >= 500) return "User limit reached (500).";
    all[email] = { email, name, role: input.role as Role, mustChange: true, createdAt: new Date().toISOString(), createdBy: by.email, ...hashPw(input.password) };
  });
  return err ? { ok: false, message: err } : { ok: true, message: `${email} created as ${input.role}. They must change the temporary password at first sign-in.` };
}

export async function updateUser(by: Session, emailIn: string, patch: { role?: string; disabled?: boolean; password?: string; name?: string }): Promise<{ ok: boolean; message: string }> {
  const email = norm(emailIn);
  if (email === adminEmail()) return { ok: false, message: "The built-in admin is managed in the Amplify environment variables." };
  if (email === by.email && (patch.disabled || (patch.role && patch.role !== "admin"))) return { ok: false, message: "You cannot disable or demote yourself." };
  if (patch.role && !ROLES.includes(patch.role as Role)) return { ok: false, message: "Unknown role." };
  if (patch.password !== undefined && patch.password.length < MIN_PASSWORD) return { ok: false, message: `At least ${MIN_PASSWORD} characters.` };
  const err = await updateUsers((all) => {
    const u = all[email];
    if (!u) return "No such user.";
    if (patch.role) u.role = patch.role as Role;
    if (patch.disabled !== undefined) u.disabled = patch.disabled;
    if (patch.name !== undefined) u.name = patch.name.replace(/[<>]/g, "").trim().slice(0, 80) || u.name;
    if (patch.password !== undefined) Object.assign(u, hashPw(patch.password), { mustChange: true });
    u.updatedAt = new Date().toISOString();
  });
  return err ? { ok: false, message: err } : { ok: true, message: patch.password !== undefined ? `Password reset for ${email}; they must change it at next sign-in.` : `${email} updated.` };
}

export async function deleteUser(by: Session, emailIn: string): Promise<{ ok: boolean; message: string }> {
  const email = norm(emailIn);
  if (email === adminEmail() || email === by.email) return { ok: false, message: "You cannot delete that user." };
  const err = await updateUsers((all) => { if (!all[email]) return "No such user."; delete all[email]; });
  return err ? { ok: false, message: err } : { ok: true, message: `${email} deleted.` };
}
