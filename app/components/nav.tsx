"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

type Item = { href: string; label: string; ico: string; desc: string };
const GROUPS: { title: string; items: Item[] }[] = [
  { title: "Inform", items: [
    { href: "/", label: "Overview", ico: "◎", desc: "Month to date, forecast, what needs attention" },
    { href: "/accounts", label: "AWS accounts", ico: "▣", desc: "Every account side by side" },
    { href: "/explorer", label: "Cost Explorer", ico: "⌕", desc: "Any dimension, tag or rule, daily or monthly" },
    { href: "/billing-centres", label: "Billing centres", ico: "⌂", desc: "Customers and business units, with markup" },
    { href: "/allocation", label: "Allocation", ico: "◔", desc: "Cost centres and shared costs" },
    { href: "/chargeback", label: "Chargeback", ico: "⇄", desc: "ERP journal, CSV and Excel" },
    { href: "/budgets", label: "Budgets", ico: "▤", desc: "Forecast with an 80% interval" },
    { href: "/anomalies", label: "Anomalies", ico: "⚡", desc: "Unusual daily spend by service" },
    { href: "/ai-costs", label: "AI & tokens", ico: "✺", desc: "Bedrock and AI services, cost per token" },
    { href: "/kubernetes", label: "Kubernetes", ico: "⎈", desc: "EKS cost per cluster" },
  ] },
  { title: "Optimize", items: [
    { href: "/actions", label: "Action Center", ico: "▶", desc: "All savings and fixes: assign, track, run" },
    { href: "/planner", label: "Savings Plan planner", ico: "◬", desc: "What-if: commitment vs savings" },
    { href: "/recommendations", label: "Recommendations", ico: "✦", desc: "Rightsizing, idle, Graviton, commitments" },
    { href: "/waste", label: "Waste scan", ico: "♻", desc: "Idle volumes, IPs, snapshots, load balancers" },
    { href: "/commitments", label: "Commitments", ico: "◑", desc: "Savings Plans and RI coverage, ESR" },
    { href: "/scheduling", label: "Non-prod scheduling", ico: "◷", desc: "Stop non-production out of hours" },
  ] },
  { title: "Operate", items: [
    { href: "/tags", label: "Tag governance", ico: "#", desc: "Mandatory tags and policy files" },
    { href: "/kpis", label: "KPI scorecard", ico: "▦", desc: "The practice against its targets" },
    { href: "/unit-economics", label: "Unit economics", ico: "÷", desc: "Cost per order, customer, transaction" },
    { href: "/focus", label: "FOCUS data", ico: "≡", desc: "FOCUS 1.0 view and CSV" },
    { href: "/reports", label: "Reports & alerts", ico: "⇩", desc: "Excel pack, Slack, Teams, email" },
  ] },
  { title: "Admin", items: [
    { href: "/admin", label: "Accounts & onboarding", ico: "⚙", desc: "Register and connect AWS accounts" },
    { href: "/admin/users", label: "Users & roles", ico: "☺", desc: "Who can sign in, and what they may do" },
  ] },
];

const withDemo = (href: string, demo: boolean) => (demo ? `${href}${href.includes("?") ? "&" : "?"}demo=1` : href);

type NavUser = { email: string; name: string; role: string } | null;
const ROLE_LABEL: Record<string, string> = { admin: "Admin", operator: "Operator", viewer: "Viewer" };

export function TopNav({ accounts, user, auth }: { accounts: { id: string; name: string }[]; user?: NavUser; auth?: boolean }) {
  const groups = auth && user?.role !== "admin" ? GROUPS.filter((g) => g.title !== "Admin") : GROUPS;
  const path = usePathname();
  const demo = useSearchParams().get("demo") === "1";
  const [open, setOpen] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => setOpen(null), [path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
      if (e.key === "Escape") { setOpen(null); setPalette(false); }
    };
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onClick); };
  }, []);

  const activeGroup = groups.find((g) => g.items.some((i) => i.href === path))?.title;
  const current = groups.flatMap((g) => g.items).find((i) => i.href === path);

  return (
    <>
      <header className="topnav" ref={ref}>
        <Link href={withDemo("/", demo)} className="brand"><span className="logo" aria-hidden="true">$</span>FinOps Hub</Link>
        <nav aria-label="Modules" className="menus">
          {groups.map((g) => (
            <div key={g.title} className="menu" onMouseLeave={() => setOpen((o) => (o === g.title ? null : o))}>
              <button type="button" className={`menubtn${activeGroup === g.title ? " active" : ""}`} aria-expanded={open === g.title}
                onClick={() => setOpen(open === g.title ? null : g.title)} onMouseEnter={() => setOpen(g.title)}>
                {g.title} <span aria-hidden="true" className="caret">▾</span>
              </button>
              {open === g.title && (
                <div className={`dropdown${g.items.length > 6 ? " two" : ""}`} role="menu">
                  {g.items.map((i) => (
                    <Link key={i.href} href={withDemo(i.href, demo)} role="menuitem" className={`dditem${path === i.href ? " active" : ""}`}>
                      <span className="ico" aria-hidden="true">{i.ico}</span>
                      <span><b>{i.label}</b><span className="dddesc">{i.desc}</span></span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>
        <div className="navright">
          {current && <span className="crumb">{activeGroup} › <b>{current.label}</b></span>}
          <button type="button" className="searchbtn" onClick={() => setPalette(true)}>⌕ Search <kbd>Ctrl K</kbd></button>
          {user && (
            <div className="menu usermenu">
              <button type="button" className="menubtn" aria-expanded={open === "__user"} onClick={() => setOpen(open === "__user" ? null : "__user")}>
                <span className="avatar" aria-hidden="true">{(user.name || user.email).slice(0, 1).toUpperCase()}</span>
                <span className="uname">{user.name || user.email}</span> <span aria-hidden="true" className="caret">▾</span>
              </button>
              {open === "__user" && (
                <div className="dropdown right" role="menu">
                  <div className="dditem static"><span><b>{user.email}</b><span className="dddesc">Role: {ROLE_LABEL[user.role] ?? user.role}</span></span></div>
                  <Link href="/account" role="menuitem" className="dditem"><span className="ico" aria-hidden="true">⚿</span><span><b>My account</b><span className="dddesc">Change your password</span></span></Link>
                  {user.role === "admin" && <Link href="/admin/users" role="menuitem" className="dditem"><span className="ico" aria-hidden="true">☺</span><span><b>Users & roles</b><span className="dddesc">Add people, set roles</span></span></Link>}
                  <form method="post" action="/api/auth/logout"><button type="submit" className="dditem signout" role="menuitem"><span className="ico" aria-hidden="true">⏻</span><span><b>Sign out</b></span></button></form>
                </div>
              )}
            </div>
          )}
        </div>
      </header>
      {palette && <Palette accounts={accounts} demo={demo} groups={groups} onClose={() => setPalette(false)} />}
    </>
  );
}

function Palette({ accounts, demo, groups, onClose }: { accounts: { id: string; name: string }[]; demo: boolean; groups: typeof GROUPS; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const all = useMemo(() => [
    ...groups.flatMap((g) => g.items.map((i) => ({ kind: g.title, label: i.label, hint: i.desc, href: i.href }))),
    ...accounts.map((a) => ({ kind: "Account", label: a.name, hint: a.id, href: `/accounts?id=${a.id}` })),
    { kind: "Action", label: demo ? "Show my data" : "View demo data", hint: "Switch data", href: demo ? "/" : "/?demo=1" },
    { kind: "Action", label: "Download Excel pack", hint: "10 sheets", href: "/api/excel" },
  ], [accounts, demo, groups]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter((x) => words.every((w) => `${x.label} ${x.hint} ${x.kind}`.toLowerCase().includes(w))).slice(0, 12);
  const go = (href: string) => {
    onClose();
    if (href.startsWith("/api/")) window.location.href = withDemo(href, demo);
    else router.push(href.includes("demo=") || href === "/" && demo ? href : withDemo(href, demo));
  };
  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Search" onMouseDown={(e) => e.stopPropagation()}>
        <input autoFocus placeholder="Search pages, accounts and actions…" value={q}
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            if (e.key === "Enter" && hits[sel]) go(hits[sel].href);
          }} />
        <ul>
          {hits.map((h, i) => (
            <li key={h.kind + h.href} className={i === sel ? "sel" : ""} onMouseEnter={() => setSel(i)} onClick={() => go(h.href)}>
              <span className="pill">{h.kind}</span> <b>{h.label}</b> <span className="muted small">{h.hint}</span>
            </li>
          ))}
          {!hits.length && <li className="muted">Nothing matches “{q}”.</li>}
        </ul>
        <div className="small muted palette-foot">↑ ↓ to move · Enter to open · Esc to close</div>
      </div>
    </div>
  );
}
