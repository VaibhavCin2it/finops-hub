import type { Metadata } from "next";
import { Suspense } from "react";
import { TopNav } from "./components/nav";
import { config } from "@/lib/config";
import "./globals.css";

export const metadata: Metadata = {
  title: "FinOps Hub",
  description: "AWS cost visibility, optimisation and governance",
};

const accounts = Object.entries(config.accounts).filter(([, a]) => !a.hidden).map(([id, a]) => ({ id, name: a.name ?? id }));

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Suspense fallback={<header className="topnav" />}><TopNav accounts={accounts} /></Suspense>
        <div className="content">
          {children}
          <div className="sitefoot">Data: AWS bill export (Athena), refreshed daily by AWS · <a href="https://github.com/VaibhavCin2it/finops-hub">Source on GitHub</a></div>
        </div>
      </body>
    </html>
  );
}
