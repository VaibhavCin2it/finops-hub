import { redirect } from "next/navigation";
import { getSession, loginEnabled } from "@/lib/auth";
import { LoginForm } from "../components/auth-forms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · FinOps Hub" };

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const next = sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/";
  if (!loginEnabled()) redirect("/");
  if (await getSession()) redirect(next);
  return (
    <div className="authwrap">
      <div className="authcard">
        <div className="authbrand"><span className="logo" style={{ width: 32, height: 32, borderRadius: 8, background: "linear-gradient(135deg,#257de0,#00b894)", color: "#fff", display: "grid", placeItems: "center" }}>$</span>FinOps Hub</div>
        <h1>Sign in</h1>
        <p className="muted small">Use the email address your administrator registered for you.</p>
        {sp.signedout && <div className="notice info">You are signed out.</div>}
        <LoginForm next={next} />
      </div>
    </div>
  );
}
