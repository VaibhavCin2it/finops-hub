"use client";
import { useMemo, useState } from "react";
import { LineChart } from "./charts";

const usd = (n: number, d = 0) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: d, minimumFractionDigits: d });
const DAYS_MONTH = 30.42;

/** Simulate a Compute Savings Plan of `hourly` $/h at `disc` discount over the daily eligible on-demand cost. */
function simulate(eligible: number[], hourly: number, disc: number) {
  const capacity = (24 * hourly) / (1 - disc); // on-demand value one day of commitment buys
  let covered = 0, total = 0, net = 0, used = 0;
  for (const e of eligible) {
    const c = Math.min(e, capacity);
    covered += c; total += e; used += c * (1 - disc);
    net += c - 24 * hourly;
  }
  const n = eligible.length || 1;
  return {
    coverage: total ? covered / total : 0,
    utilisation: hourly ? used / (24 * hourly * n) : 0,
    monthlyNet: (net / n) * DAYS_MONTH,
    monthlyCommit: hourly * 24 * DAYS_MONTH,
    esr: total ? net / total : 0,
  };
}

export function Planner({ days, eligible, existingHourly, defaultDiscount, discountSource }: { days: string[]; eligible: number[]; existingHourly: number; defaultDiscount: number; discountSource: string }) {
  const maxHourly = Math.max(...eligible, 1) / 24;
  const [disc, setDisc] = useState(defaultDiscount);
  const d = disc / 100;
  const curve = useMemo(() => {
    const steps = 60;
    return Array.from({ length: steps + 1 }, (_, i) => {
      const h = (maxHourly * (1 - d) * 1.1 * i) / steps;
      return { h, ...simulate(eligible, h, d) };
    });
  }, [eligible, d, maxHourly]);
  const best = curve.reduce((m, x) => (x.monthlyNet > m.monthlyNet ? x : m), curve[0]);
  const sorted = [...eligible].sort((a, b) => a - b);
  const p10 = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const safe = (p10 * (1 - d)) / 24; // fully used on 90% of days
  const [hourly, setHourly] = useState(() => Math.max(existingHourly, Math.round(safe * 100) / 100));
  const sim = simulate(eligible, hourly, d);
  const capacity = (24 * hourly) / (1 - d);
  const extra = hourly - existingHourly;
  const avg = eligible.reduce((t, v) => t + v, 0) / (eligible.length || 1);

  return (
    <div>
      <div className="card">
        <div className="planner-controls">
          <label>Hourly commitment (total, incl. existing)
            <input type="range" min={0} max={Math.max(curve[curve.length - 1].h, existingHourly)} step={0.01} value={hourly} onChange={(e) => setHourly(+e.target.value)} />
            <b className="big">{usd(hourly, 2)}/hour</b>
          </label>
          <label>Discount vs on-demand: <b>{disc}%</b>
            <input type="range" min={5} max={60} step={1} value={disc} onChange={(e) => setDisc(+e.target.value)} />
            <span className="muted small">Default {defaultDiscount}%: {discountSource}.</span>
          </label>
          <div className="seg">
            <button type="button" className="btn" onClick={() => setHourly(Math.round(safe * 100) / 100)}>Conservative {usd(safe, 2)}/h</button>
            <button type="button" className="btn primary" onClick={() => setHourly(Math.round(best.h * 100) / 100)}>Best value {usd(best.h, 2)}/h</button>
            <button type="button" className="btn" onClick={() => setHourly(Math.round(existingHourly * 100) / 100)}>Current {usd(existingHourly, 2)}/h</button>
          </div>
        </div>
      </div>
      <div className="tiles">
        <div className="tile hero"><div className="label">Net saving</div><div className="value">{usd(sim.monthlyNet)}<span className="per">/mo</span></div><div className="sub">{usd(sim.monthlyNet * 12)} a year · ESR {(sim.esr * 100).toFixed(1)}%</div></div>
        <div className="tile"><div className="label">Coverage</div><div className="value">{(sim.coverage * 100).toFixed(0)}%</div><div className="sub">of eligible compute (target 70-85%)</div></div>
        <div className="tile"><div className="label">Utilisation</div><div className={`value ${sim.utilisation < 0.95 && hourly ? "bad-text" : ""}`}>{hourly ? `${(sim.utilisation * 100).toFixed(1)}%` : "-"}</div><div className="sub">of the commitment used (target ≥ 95%)</div></div>
        <div className="tile"><div className="label">To buy</div><div className="value">{extra > 0.005 ? `${usd(extra, 2)}/h` : "Nothing"}</div><div className="sub">{extra > 0.005 ? `${usd(extra * 24 * 365)} a year commitment on top of current` : `Current ${usd(existingHourly, 2)}/h covers this`}</div></div>
      </div>
      <div className="grid2e">
        <div className="card">
          <h2 className="ct">Eligible compute per day vs what the plan covers</h2>
          <p className="small muted ch">On-demand price of EC2, Fargate and Lambda usage. Average {usd(avg)}/day. Above the dashed line is paid on-demand; below it, unused days waste commitment.</p>
          <LineChart labels={days} series={[{ key: "Eligible on-demand cost", values: eligible }, { key: "Plan covers up to", values: days.map(() => capacity) }]} height={240} w={620} />
        </div>
        <div className="card">
          <h2 className="ct">Net monthly saving by commitment</h2>
          <p className="small muted ch">Rises while the commitment is fully used, then falls as unused commitment grows. Best value is the peak; conservative is fully used on 9 days out of 10.</p>
          <LineChart labels={curve.map((x) => `$${x.h.toFixed(2)}`)} series={[{ key: "Net saving / month", values: curve.map((x) => Math.max(0, x.monthlyNet)) }]} height={240} w={620} target={{ value: Math.max(0, sim.monthlyNet), label: "your choice" }} />
        </div>
      </div>
      <p className="small muted">Simulated on daily totals over the last {days.length} days, so hour-to-hour swings are smoothed: stay near the conservative value unless usage is steady around the clock. Buy in steps (for example a third each month) so plans expire at different times.</p>
    </div>
  );
}
