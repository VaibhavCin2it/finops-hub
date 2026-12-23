// Server-rendered SVG charts. Colors come from CSS variables (light/dark), series hues in fixed order.
// Every mark has a native tooltip; time charts add a full-height hover column listing all values at that x.

export const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];
export const OTHER = "var(--other)";
const GREY = new Set(["Everything else", "Other", "Unallocated"]);
export const colorFor = (i: number, key: string) => (GREY.has(key) ? OTHER : SERIES[i % SERIES.length]);

export const money = (n: number) => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `$${(a / 1e6).toFixed(1)}M` : a >= 1000 ? `$${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}k` : `$${a.toFixed(a < 10 && a > 0 ? 1 : 0)}`;
  return n < 0 ? "-" + s : s;
};
const fullMoney = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => n <= s) ?? 10;
  return step * p;
}

export function Legend({ keys, values }: { keys: string[]; values?: number[] }) {
  return (
    <div className="legend">
      {keys.map((k, i) => (
        <span key={k}><i style={{ background: colorFor(i, k) }} />{k}{values && <b>{money(values[i])}</b>}</span>
      ))}
    </div>
  );
}

/** Stacked bars over time (months or days). series[i].values align with labels. */
export function StackedBars({ labels, series, height = 260, labelEvery, showTotals = true, fmt = money, w = 1000, legend = true }: {
  labels: string[]; series: { key: string; values: number[] }[]; height?: number; labelEvery?: number; showTotals?: boolean; fmt?: (n: number) => string; w?: number; legend?: boolean;
}) {
  if (!labels.length || !series.length) return <p className="muted">No data for this period yet.</p>;
  const W = w, H = height, L = 56, B = 26, T = showTotals ? 20 : 8;
  const totals = labels.map((_, i) => series.reduce((t, s) => t + Math.max(0, s.values[i] ?? 0), 0));
  const max = niceMax(Math.max(...totals));
  const slot = (W - L) / labels.length;
  const bw = Math.max(2, Math.min(56, slot * 0.62));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const every = labelEvery ?? Math.max(1, Math.ceil(labels.length / (W / 85)));
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Stacked cost over time">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W} y1={y(max * f)} y2={y(max * f)} className={f === 0 ? "baseline" : "gridline"} />
            <text x={L - 8} y={y(max * f) + 4} textAnchor="end">{fmt(max * f)}</text>
          </g>
        ))}
        {labels.map((lab, i) => {
          let acc = 0;
          const x = L + i * slot + (slot - bw) / 2;
          const segs = series.map((s, k) => ({ key: s.key, v: Math.max(0, s.values[i] ?? 0), k })).filter((s) => s.v > 0);
          return (
            <g key={lab}>
              {segs.map((s, j) => {
                const y1 = y(acc + s.v);
                const h = y(acc) - y1;
                acc += s.v;
                const top = j === segs.length - 1;
                const gap = j > 0 && h > 3 ? 1 : 0;
                return (
                  <rect key={s.key} className="mark" x={x} y={y1 + (top ? 0 : 0)} width={bw} height={Math.max(0, h - gap)}
                    rx={top ? Math.min(3, bw / 3) : 0} style={{ fill: colorFor(s.k, s.key) }}>
                    <title>{`${lab} · ${s.key}: ${fullMoney(s.v)}`}</title>
                  </rect>
                );
              })}
              <rect className="hit" x={L + i * slot} y={T} width={slot} height={H - T - B}>
                <title>{[`${lab}: ${fullMoney(totals[i])}`, ...series.map((s) => `${s.key}: ${fullMoney(s.values[i] ?? 0)}`)].join("\n")}</title>
              </rect>
              {showTotals && labels.length <= 14 && totals[i] > 0 && (
                <text x={x + bw / 2} y={y(totals[i]) - 6} textAnchor="middle" style={{ fill: "var(--ink)", fontWeight: 600 }}>{fmt(totals[i])}</text>
              )}
              {i % every === 0 && <text x={x + bw / 2} y={H - 7} textAnchor="middle">{lab.length === 10 ? lab.slice(5) : lab}</text>}
            </g>
          );
        })}
      </svg>
      {legend && <Legend keys={series.map((s) => s.key)} />}
    </>
  );
}

/** Daily bars with a 7-day average line; flagged days drawn in the critical status color. */
export function DailyChart({ days, spikes }: { days: { day: string; cost: number }[]; spikes: Set<string> }) {
  if (!days.length) return <p className="muted">Daily data appears after the first daily bill export.</p>;
  const W = 1000, H = 250, L = 56, B = 26, T = 10;
  const max = niceMax(Math.max(...days.map((d) => d.cost)));
  const slot = (W - L) / days.length;
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const avg = days.map((_, i) => { const w = days.slice(Math.max(0, i - 6), i + 1); return w.reduce((t, d) => t + d.cost, 0) / w.length; });
  const every = Math.max(1, Math.ceil(days.length / 10));
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Daily spend">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W} y1={y(max * f)} y2={y(max * f)} className={f === 0 ? "baseline" : "gridline"} />
            <text x={L - 8} y={y(max * f) + 4} textAnchor="end">{money(max * f)}</text>
          </g>
        ))}
        {days.map((d, i) => (
          <g key={d.day}>
            <rect className="mark" x={L + i * slot + 1} y={y(d.cost)} width={Math.max(1, slot - 2)} height={Math.max(0, H - B - y(d.cost))} rx={Math.min(3, slot / 4)}
              style={{ fill: spikes.has(d.day) ? "var(--critical)" : "var(--s1)", opacity: spikes.has(d.day) ? 1 : 0.55 }} />
            <rect className="hit" x={L + i * slot} y={T} width={slot} height={H - T - B}>
              <title>{`${d.day}: ${fullMoney(d.cost)}\n7-day average: ${fullMoney(avg[i])}${spikes.has(d.day) ? "\nUnusual spike" : ""}`}</title>
            </rect>
            {i % every === 0 && <text x={L + i * slot + slot / 2} y={H - 7} textAnchor="middle">{d.day.slice(5)}</text>}
          </g>
        ))}
        <polyline fill="none" style={{ stroke: "var(--s1)" }} strokeWidth="2" pointerEvents="none"
          points={avg.map((v, i) => `${L + i * slot + slot / 2},${y(v)}`).join(" ")} />
      </svg>
      <div className="legend">
        <span><i style={{ background: "var(--s1)", opacity: 0.55 }} />Daily cost</span>
        <span><i style={{ background: "var(--s1)", height: 3, verticalAlign: 3 }} />7-day average</span>
        <span><i style={{ background: "var(--critical)" }} />Unusual spike</span>
      </div>
    </>
  );
}

/** Lines over time, one y-axis. Optional target line. */
export function LineChart({ labels, series, height = 240, fmt = money, target, w = 1000 }: {
  labels: string[]; series: { key: string; values: (number | null)[] }[]; height?: number; fmt?: (n: number) => string; target?: { value: number; label: string }; w?: number;
}) {
  const vals = series.flatMap((s) => s.values.filter((v): v is number => v != null));
  if (!labels.length || !vals.length) return <p className="muted">Not enough data yet.</p>;
  const W = w, H = height, L = 64, B = 26, T = 12, R = 24;
  const max = niceMax(Math.max(...vals, target?.value ?? 0) * 1.05);
  const step = labels.length > 1 ? (W - L - R) / (labels.length - 1) : 0;
  const x = (i: number) => L + i * step;
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const every = Math.max(1, Math.ceil(labels.length / (W / 85)));
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Trend">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} className={f === 0 ? "baseline" : "gridline"} />
            <text x={L - 8} y={y(max * f) + 4} textAnchor="end">{fmt(max * f)}</text>
          </g>
        ))}
        {target && (
          <g>
            <line x1={L} x2={W - R} y1={y(target.value)} y2={y(target.value)} strokeDasharray="5 4" style={{ stroke: "var(--muted)" }} />
            <text x={L + 8} y={y(target.value) - 6} textAnchor="start">{target.label}</text>
          </g>
        )}
        {series.map((s, k) => {
          const pts = s.values.map((v, i) => (v == null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(" ");
          return (
            <g key={s.key}>
              <polyline points={pts} fill="none" strokeWidth="2" style={{ stroke: colorFor(k, s.key) }} />
              {s.values.map((v, i) => v != null && labels.length <= 24 && (
                <circle key={i} cx={x(i)} cy={y(v)} r="4" style={{ fill: colorFor(k, s.key), stroke: "var(--card)" }} strokeWidth="2" />
              ))}
            </g>
          );
        })}
        {labels.map((lab, i) => (
          <g key={lab}>
            <rect className="hit" x={x(i) - Math.max(step, 8) / 2} y={T} width={Math.max(step, 8)} height={H - T - B}>
              <title>{[lab, ...series.map((s) => `${s.key}: ${s.values[i] == null ? "-" : fmt(s.values[i]!)}`)].join("\n")}</title>
            </rect>
            {i % every === 0 && <text x={x(i)} y={H - 7} textAnchor="middle">{lab.length === 10 ? lab.slice(5) : lab}</text>}
          </g>
        ))}
      </svg>
      {series.length > 1 && <Legend keys={series.map((s) => s.key)} />}
    </>
  );
}

/** Semi-circle gauge with a target band. value and band are 0..1. */
export function Gauge({ value, label, band, sub }: { value: number | null; label: string; band: [number, number]; sub?: string }) {
  const W = 220, H = 128, cx = 110, cy = 112, r = 88;
  const pt = (f: number) => { const a = Math.PI * (1 - Math.min(1, Math.max(0, f))); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; };
  const arc = (f0: number, f1: number) => { const [x0, y0] = pt(f0), [x1, y1] = pt(f1); return `M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`; };
  const ok = value != null && value >= band[0] && value <= band[1];
  const near = value != null && !ok && value >= band[0] - 0.1;
  const color = value == null ? "var(--other)" : ok ? "var(--good)" : near ? "var(--warning)" : "var(--critical)";
  return (
    <div className="gauge">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxWidth: 240 }} role="img" aria-label={`${label}: ${value == null ? "no data" : (value * 100).toFixed(0) + "%"}`}>
        <path d={arc(0, 1)} fill="none" style={{ stroke: "var(--neutral-bg)" }} strokeWidth="16" strokeLinecap="round" />
        <path d={arc(band[0], Math.min(1, band[1]))} fill="none" style={{ stroke: "var(--good)", opacity: 0.25 }} strokeWidth="16" />
        {value != null && value > 0.003 && <path d={arc(0, value)} fill="none" style={{ stroke: color }} strokeWidth="16" strokeLinecap="round" />}
        <title>{`Target ${(band[0] * 100).toFixed(0)}${band[1] < 1 ? `-${(band[1] * 100).toFixed(0)}` : "+"}%`}</title>
      </svg>
      <div className="gv">{value == null ? "-" : `${(value * 100).toFixed(0)}%`}</div>
      <div className="gl"><b style={{ color: "var(--ink)" }}>{label}</b></div>
      <div className="gl">{sub ?? `Target ${(band[0] * 100).toFixed(0)}${band[1] < 1 ? `–${(band[1] * 100).toFixed(0)}` : "+"}%`}</div>
    </div>
  );
}

/** One horizontal composition bar with a legend (values shown). */
export function CompositionBar({ parts }: { parts: { key: string; value: number }[] }) {
  const pos = parts.filter((p) => p.value > 0);
  const total = pos.reduce((t, p) => t + p.value, 0) || 1;
  return (
    <>
      <div className="stackbar">
        {pos.map((p) => {
          const i = parts.indexOf(p);
          return <span key={p.key} style={{ width: `${(p.value / total) * 100}%`, background: colorFor(i, p.key) }} title={`${p.key}: ${fullMoney(p.value)} (${((p.value / total) * 100).toFixed(1)}%)`} />;
        })}
      </div>
      <Legend keys={parts.map((p) => p.key)} values={parts.map((p) => p.value)} />
    </>
  );
}

/** Small inline trend for a table row. */
export function Sparkline({ values, color = "var(--s1)" }: { values: number[]; color?: string }) {
  const W = 90, H = 24, max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * (W - 4) + 2},${H - 2 - (v / max) * (H - 4)}`).join(" ");
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <polyline points={pts} fill="none" style={{ stroke: color }} strokeWidth="1.6" />
    </svg>
  );
}
