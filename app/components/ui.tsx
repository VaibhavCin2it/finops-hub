import Link from "next/link";
import type { ReactNode } from "react";

export const usd = (n: number | null | undefined, digits = 0) =>
  n == null || !Number.isFinite(n) ? "-" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: digits, minimumFractionDigits: digits });
export const pct = (n: number | null | undefined, digits = 0) => (n == null || !Number.isFinite(n) ? "-" : `${(n * 100).toFixed(digits)}%`);
export const signedPct = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "-" : `${n > 0 ? "+" : ""}${(n * 100).toFixed(1)}%`);
export const changeClass = (n: number | null | undefined, upIsBad = true) =>
  n == null ? "muted" : n > 0.05 ? (upIsBad ? "bad-text" : "good-text") : n < -0.05 ? (upIsBad ? "good-text" : "bad-text") : "muted";

export type PageProps = { searchParams: Promise<Record<string, string | undefined>> };

/** Builds a link that keeps ?demo=1. */
export function href(path: string, demo: boolean, extra: Record<string, string | number | undefined> = {}) {
  const p = new URLSearchParams();
  if (demo) p.set("demo", "1");
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

export function Header({ title, sub, path, demo, children, updated }: { title: string; sub?: string; path: string; demo: boolean; children?: ReactNode; updated?: string }) {
  return (
    <div className="topbar">
      <div>
        <h1>{title} {demo && <span className="pill warn" style={{ verticalAlign: 4, marginLeft: 6 }}>Demo data</span>}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      <div className="actions">
        {updated && <span className="muted small">Updated {new Date(updated).toUTCString().slice(5, 22)} UTC</span>}
        {children}
        <Link className="btn" href={href(path, demo, { refresh: 1 })} prefetch={false}>↻ Refresh</Link>
        <Link className="btn" href={demo ? path : `${path}?demo=1`}>{demo ? "Show my data" : "View demo"}</Link>
      </div>
    </div>
  );
}

export function Tile({ label, value, sub, tone, hero }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "good" | "bad" | "warn"; hero?: boolean }) {
  return (
    <div className={`tile${hero ? " hero" : ""}`}>
      <div className="label">{label}</div>
      <div className={`value ${tone ? tone + "-text" : ""}`}>{value}</div>
      {sub != null && <div className="sub">{sub}</div>}
    </div>
  );
}

export function Card({ title, hint, children, right, id }: { title?: ReactNode; hint?: ReactNode; children: ReactNode; right?: ReactNode; id?: string }) {
  return (
    <section className="card" id={id}>
      {(title || right) && (
        <div className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {hint && <p className="hint">{hint}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

const STATUS_ICON = { good: "✓", warn: "!", serious: "▲", bad: "✕", info: "i", neutral: "•" } as const;
export type Tone = keyof typeof STATUS_ICON;
/** Status pill: icon + label, never color alone. */
export function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`pill ${tone === "neutral" ? "" : tone}`}><span aria-hidden="true">{STATUS_ICON[tone]}</span>{children}</span>;
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn" | "bad"; title?: ReactNode; children?: ReactNode }) {
  return <div className={`notice ${tone}`}>{title && <b>{title}</b>}{children}</div>;
}

export function UsageBar({ value, tone }: { value: number | null; tone?: "good" | "warn" | "bad" }) {
  if (value == null) return <span className="muted">-</span>;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div className={`bar ${tone ?? ""}`} style={{ flex: 1 }}><span style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} /></div>
      <span className="muted small" style={{ minWidth: 38, textAlign: "right" }}>{pct(value)}</span>
    </div>
  );
}

export function Errors({ errors }: { errors: { account?: string; region?: string; what?: string; error: string; accountId?: string; name?: string }[] }) {
  if (!errors.length) return null;
  const shown = errors.slice(0, 6);
  return (
    <Notice tone="warn" title={`${errors.length} data source${errors.length > 1 ? "s" : ""} could not be read`}>
      <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
        {shown.map((e, i) => (
          <li key={i} className="small">{[e.what ?? e.name, e.account ?? e.accountId, e.region].filter((x) => x && x !== "-").join(" · ")}: <span className="muted">{e.error}</span></li>
        ))}
      </ul>
      {errors.length > shown.length && <div className="small muted">…and {errors.length - shown.length} more.</div>}
      {(() => {
        const ids = [...new Set(errors.filter((e) => /no identity-based policy allows|UnauthorizedOperation|is not authorized to perform/i.test(e.error) && !/explicit deny/i.test(e.error))
          .map((e) => [e.account, e.accountId, e.error.match(/arn:aws:sts::(\d{12}):/)?.[1]].find((x) => x && /^\d{12}$/.test(x)))
          .filter(Boolean) as string[])];
        return ids.length ? (
          <div className="small" style={{ marginTop: 6 }}>
            <b>Fix:</b> the FinOps stack in {ids.join(", ")} is from an older template. In that account&apos;s CloudShell (us-east-1) run{" "}
            <code>curl -sO https://raw.githubusercontent.com/VaibhavCin2it/finops-hub/main/infra/onboard-account.sh && bash onboard-account.sh {ids[0]}</code>
            {" "}(see <a href="/admin">Admin</a> for every account).
          </div>
        ) : null;
      })()}
    </Notice>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Top-N keys by total + "Other". */
export function topKeys(totals: Map<string, number>, n: number) {
  return [...totals].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
}
