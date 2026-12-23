import type { Metadata } from "next";
import { Suspense } from "react";
import { TopNav } from "./components/nav";
import { config } from "@/lib/config";
import { getSession, loginEnabled } from "@/lib/auth";
import "./globals.css";

export const metadata: Metadata = {
  title: "FinOps Hub",
  description: "AWS cost visibility, optimisation and governance",
};

const accounts = Object.entries(config.accounts).filter(([, a]) => !a.hidden).map(([id, a]) => ({ id, name: a.name ?? id }));

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const auth = loginEnabled();
  const user = auth ? await getSession() : null;
  const showNav = !auth || !!user;
  return (
    <html lang="en">
      <body>
        {showNav && <Suspense fallback={<header className="topnav" />}><TopNav accounts={accounts} user={user} auth={auth} /></Suspense>}
        <div className="content">
          {!auth && <div className="authbanner">Sign-in is off: anyone with the link can see this dashboard. <a href="/admin/users">Turn on sign-in</a></div>}
          {children}
          <div className="sitefoot">Data: AWS bill export (Athena), refreshed daily by AWS · <a href="https://github.com/VaibhavCin2it/finops-hub">Source on GitHub</a></div>
        </div>
      </body>
    </html>
  );
}
