import { redirect } from "next/navigation";
import { getSession, can, loginEnabled, listUsers, type PublicUser } from "@/lib/auth";
import { errText } from "@/lib/aws";
import { Header, Card, Notice } from "../../components/ui";
import { UserAdmin } from "../../components/user-admin";

export const dynamic = "force-dynamic";

export default async function Users() {
  if (!loginEnabled()) {
    return (
      <>
        <Header title="Users & roles" path="/admin/users" demo={false} />
        <main>
          <Notice tone="warn" title="Sign-in is off: the dashboard is open to anyone with the link">
            Turn it on in the Amplify console: your app → <b>Hosting → Environment variables</b> → add
            <code> FINOPS_ADMIN_EMAIL</code> (your email) and <code>FINOPS_ADMIN_PASSWORD</code> (a password of 12+ characters that only you know),
            then <b>Redeploy</b>. Sign in with them, come back here and add your team.
          </Notice>
        </main>
      </>
    );
  }
  const s = await getSession();
  if (!can.admin(s)) redirect("/?denied=admin");
  let users: PublicUser[] = [];
  let error: string | undefined;
  try { users = await listUsers(); } catch (e) { error = errText(e); }
  return (
    <>
      <Header title="Users & roles" sub="Who can sign in, and what each person may do. Only admins see this page." path="/admin/users" demo={false} />
      <main>
        {error && <Notice tone="bad" title="The user list could not be read">{error}. Users are kept in the hub&apos;s state bucket; run the onboarding script in the hub account if the bucket is missing.</Notice>}
        <Card title="Roles">
          <div className="rolebox">
            <div><b>Admin</b><br />Everything: users and roles, account onboarding, settings, actions.</div>
            <div><b>Operator</b><br />Every report, plus running actions (gp2→gp3, stop idle, tags, budgets) and updating the Action Center.</div>
            <div><b>Viewer</b><br />Read-only: every report and download, no changes.</div>
          </div>
        </Card>
        <UserAdmin initial={users} me={s!.email} />
      </main>
    </>
  );
}
