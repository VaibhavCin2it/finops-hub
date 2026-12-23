"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

const GROUPS: { title: string; items: [string, string, string][] }[] = [
  { title: "Inform", items: [
    ["/", "Overview", "◎"], ["/accounts", "AWS accounts", "▣"], ["/explorer", "Cost Explorer", "⌕"], ["/allocation", "Allocation", "◔"], ["/chargeback", "Chargeback", "⇄"],
    ["/budgets", "Budgets", "▤"], ["/anomalies", "Anomalies", "⚡"], ["/kubernetes", "Kubernetes", "⎈"],
  ] },
  { title: "Optimize", items: [
    ["/recommendations", "Recommendations", "✦"], ["/waste", "Waste scan", "♻"], ["/commitments", "Commitments", "◑"], ["/scheduling", "Non-prod scheduling", "◷"],
  ] },
  { title: "Operate", items: [
    ["/tags", "Tag governance", "#"], ["/kpis", "KPI scorecard", "▦"], ["/unit-economics", "Unit economics", "÷"], ["/focus", "FOCUS data", "≡"], ["/reports", "Reports & alerts", "⇩"],
  ] },
  { title: "Admin", items: [["/admin", "Accounts & onboarding", "⚙"]] },
];

export function Nav() {
  const path = usePathname();
  const demo = useSearchParams().get("demo") === "1";
  return (
    <nav aria-label="Modules">
      {GROUPS.map((g) => (
        <div key={g.title}>
          <div className="navgroup">{g.title}</div>
          {g.items.map(([href, label, ico]) => (
            <Link key={href} href={demo ? `${href}?demo=1` : href} className={`navlink${path === href ? " active" : ""}`}>
              <span className="ico" aria-hidden="true">{ico}</span>{label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}
