import type { Metadata } from "next";
import { Suspense } from "react";
import { Nav } from "./components/nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "FinOps Hub",
  description: "AWS cost visibility, optimisation and governance",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <aside className="side">
            <div className="brand"><span className="logo" aria-hidden="true">$</span>FinOps Hub</div>
            <Suspense fallback={null}><Nav /></Suspense>
            <div className="foot">
              Data: AWS bill export (Athena), refreshed daily by AWS.<br />
              <a href="https://github.com/VaibhavCin2it/finops-hub">Source on GitHub</a>
            </div>
          </aside>
          <div className="content">{children}</div>
        </div>
      </body>
    </html>
  );
}
