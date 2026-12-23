import { redirect } from "next/navigation";
import { getSession, loginEnabled } from "@/lib/auth";
import { Header, Card, Notice } from "../components/ui";
import { PasswordForm } from "../components/auth-forms";

export const dynamic = "force-dynamic";

const ROLE_TEXT: Record<string, string> = {
  admin: "Admin: everything, including users, onboarding and actions.",
  operator: "Operator: view everything, run optimisation actions and update the Action Center.",
  viewer: "Viewer: read-only access to every report.",
};

export default async function Account({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (!loginEnabled()) redirect("/");
  const s = await getSession();
  if (!s) redirect("/login");
  const builtIn = s.email === (process.env.FINOPS_ADMIN_EMAIL ?? "").trim().toLowerCase();
  return (
    <>
      <Header title="My account" sub={`${s.name} · ${s.email}`} path="/account" demo={false} />
      <main>
        {sp.first && <Notice tone="warn" title="Choose your own password">Your administrator gave you a temporary password. Set a new one before you continue.</Notice>}
        <Card title="Role"><p className="small">{ROLE_TEXT[s.role]}</p></Card>
        <Card title="Password">
          {builtIn
            ? <p className="small muted">You are the built-in administrator. Your password is the Amplify environment variable FINOPS_ADMIN_PASSWORD: change it there (Hosting → Environment variables) and redeploy.</p>
            : <PasswordForm first={!!sp.first} />}
        </Card>
        <Card title="Sign out">
          <form method="post" action="/api/auth/logout"><button type="submit">Sign out</button></form>
        </Card>
      </main>
    </>
  );
}
