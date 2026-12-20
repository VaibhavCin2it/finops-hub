export const PALETTE = ["#2563eb", "#0d9488", "#d97706", "#7c3aed", "#db2777", "#94a3b8"];

const money = (n: number) =>
  n >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `$${n.toFixed(0)}`;

/** Daily spend bars (last 60 days) with a 7-day average line; spike days in red. */
export function DailyChart({ days, spikes }: { days: { day: string; cost: number }[]; spikes: Set<string> }) {
  if (!days.length) return <p className="muted">Daily data appears after the first daily bill export.</p>;
  const W = 640, H = 240, L = 58, B = 28, T = 10;
  const max = Math.max(...days.map((d) => d.cost)) * 1.1 || 1;
  const bw = (W - L) / days.length;
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const avg = days.map((_, i) => {
    const w = days.slice(Math.max(0, i - 6), i + 1);
    return w.reduce((t, d) => t + d.cost, 0) / w.length;
  });
  const ticks = [0, max / 2, max];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Daily spend, last 60 days">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="#e3e6ea" />
          <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="13" fill="#5b6470">{money(t)}</text>
        </g>
      ))}
      {days.map((d, i) => (
        <rect key={d.day} x={L + i * bw + 1} y={y(d.cost)} width={Math.max(1, bw - 2)} height={H - B - y(d.cost)}
          fill={spikes.has(d.day) ? "#c2410c" : "#93b4f5"}>
          <title>{`${d.day}: $${d.cost.toFixed(2)}${spikes.has(d.day) ? " (spike)" : ""}`}</title>
        </rect>
      ))}
      <polyline fill="none" stroke="#1e3a8a" strokeWidth="2"
        points={avg.map((v, i) => `${L + i * bw + bw / 2},${y(v)}`).join(" ")} />
      {days.map((d, i) => (i % 14 === 0) && (
        <text key={"l" + d.day} x={L + i * bw + bw / 2} y={H - 8} textAnchor="middle" fontSize="13" fill="#5b6470">{d.day.slice(5)}</text>
      ))}
    </svg>
  );
}

/** Monthly totals stacked by the top services. */
export function StackedMonths({ stack, keys }: { stack: { month: string; total: number; parts: { key: string; cost: number }[] }[]; keys: string[] }) {
  if (!stack.some((s) => s.total > 0)) return <p className="muted">Monthly totals appear after the first bill export.</p>;
  const W = 1000, H = 240, L = 52, B = 28, T = 22;
  const max = Math.max(1, ...stack.map((s) => s.parts.reduce((t, p) => t + p.cost, 0))) * 1.08;
  const slot = (W - L) / stack.length, bw = Math.min(90, slot * 0.6);
  const h = (v: number) => (H - T - B) * (v / max);
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Monthly spend by service">
        {[0, max / 2, max].map((t) => (
          <g key={t}>
            <line x1={L} x2={W} y1={H - B - h(t)} y2={H - B - h(t)} stroke="#e3e6ea" />
            <text x={L - 6} y={H - B - h(t) + 4} textAnchor="end" fontSize="11" fill="#5b6470">{money(t)}</text>
          </g>
        ))}
        {stack.map((s, i) => {
          let acc = 0;
          const x = L + i * slot + (slot - bw) / 2;
          const sum = s.parts.reduce((t, p) => t + p.cost, 0);
          return (
            <g key={s.month}>
              {s.parts.map((p, k) => {
                const y0 = H - B - h(acc + p.cost);
                acc += p.cost;
                return <rect key={p.key} x={x} y={y0} width={bw} height={Math.max(0, h(p.cost))} fill={PALETTE[k % PALETTE.length]}><title>{`${s.month} · ${p.key}: $${p.cost.toFixed(2)}`}</title></rect>;
              })}
              <text x={x + bw / 2} y={H - B - h(sum) - 6} textAnchor="middle" fontSize="12" fontWeight="600" fill="#1b1f24">{money(s.total)}</text>
              <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="#5b6470">{s.month}</text>
            </g>
          );
        })}
      </svg>
      <div className="legend">
        {[...keys, "Everything else"].map((k, i) => (
          <span key={k}><i style={{ background: PALETTE[i % PALETTE.length] }} />{k}</span>
        ))}
      </div>
    </>
  );
}

/** One horizontal stacked bar for this month's charge types. */
export function ChargeBar({ groups }: { groups: Record<string, number> }) {
  const order = ["Usage", "Commitments", "Support & fees", "Tax"];
  const positive = order.map((k) => ({ k, v: Math.max(0, groups[k] ?? 0) }));
  const total = positive.reduce((t, p) => t + p.v, 0) || 1;
  const credits = groups["Credits & discounts"] ?? 0;
  return (
    <>
      <div className="stackbar">
        {positive.map((p, i) => p.v > 0 && (
          <span key={p.k} style={{ width: `${(p.v / total) * 100}%`, background: PALETTE[i] }} title={`${p.k}: $${p.v.toFixed(2)}`} />
        ))}
      </div>
      <div className="legend">
        {positive.map((p, i) => (
          <span key={p.k}><i style={{ background: PALETTE[i] }} />{p.k} <b>${p.v.toLocaleString("en-US", { maximumFractionDigits: 0 })}</b></span>
        ))}
        <span><i style={{ background: "#15803d" }} />Credits &amp; discounts <b className="ok-text">{credits ? `-$${Math.abs(credits).toLocaleString("en-US", { maximumFractionDigits: 0 })}` : "$0"}</b></span>
      </div>
    </>
  );
}

/** Small inline 6-month trend for a table row. */
export function Sparkline({ values }: { values: number[] }) {
  const W = 90, H = 24, max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * (W - 4) + 2},${H - 2 - (v / max) * (H - 4)}`).join(" ");
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <polyline points={pts} fill="none" stroke="#2563eb" strokeWidth="1.6" />
    </svg>
  );
}
