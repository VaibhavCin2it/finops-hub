"use client";
import { useMemo, useState } from "react";
import { StackedBars, LineChart, colorFor, money } from "./charts";

type Series = { key: string; values: number[] };
const fmtUsd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 100 ? 2 : 0 });

/**
 * Interactive daily trend: pick the range, switch between "by series" and "total + 7-day average",
 * and click legend entries to hide or show a series (colours stay with the series).
 */
export function TrendExplorer({ labels, series, ranges = [14, 30, 60, 90], defaultRange = 30, seriesLabel = "service", height = 240 }: {
  labels: string[]; series: Series[]; ranges?: number[]; defaultRange?: number; seriesLabel?: string; height?: number;
}) {
  const [range, setRange] = useState<number | "mtd">(defaultRange);
  const [mode, setMode] = useState<"stack" | "total" | "cumulative">("stack");
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const month = labels.length ? labels[labels.length - 1].slice(0, 7) : "";
  const start = range === "mtd" ? Math.max(0, labels.findIndex((d) => d.startsWith(month))) : Math.max(0, labels.length - range);
  const shown = labels.slice(start);
  const view = useMemo(() => series.map((s) => ({ key: s.key, values: s.values.slice(start).map((v) => (hidden.has(s.key) ? 0 : v)) })), [series, start, hidden]);
  const totals = shown.map((_, i) => view.reduce((t, s) => t + (s.values[i] ?? 0), 0));
  const sum = totals.reduce((t, v) => t + v, 0);
  const n = shown.length || 1;
  const prevStart = Math.max(0, start - shown.length);
  const prev = start > 0 ? series.reduce((t, s) => t + (hidden.has(s.key) ? 0 : s.values.slice(prevStart, start).reduce((a, b) => a + b, 0)), 0) : null;
  const prevComplete = start - prevStart === shown.length;
  const change = prev && prevComplete ? sum / prev - 1 : null;
  const peak = totals.reduce((m, v, i) => (v > totals[m] ? i : m), 0);
  const avg7 = totals.map((_, i) => (i < 6 ? null : totals.slice(i - 6, i + 1).reduce((a, b) => a + b, 0) / 7));
  let run = 0;
  const cumulative = totals.map((v) => (run += v));

  const toggle = (k: string) => setHidden((h) => { const x = new Set(h); if (x.has(k)) x.delete(k); else x.add(k); return x; });
  const only = (k: string) => setHidden(new Set(series.map((s) => s.key).filter((x) => x !== k)));

  if (!labels.length || !series.length) return <p className="muted">No daily cost data yet.</p>;
  return (
    <div>
      <div className="trend-controls">
        <div className="seg" role="group" aria-label="Range">
          {ranges.map((r) => <button key={r} type="button" className={`btn${range === r ? " primary" : ""}`} onClick={() => setRange(r)}>{r}d</button>)}
          <button type="button" className={`btn${range === "mtd" ? " primary" : ""}`} onClick={() => setRange("mtd")}>This month</button>
        </div>
        <div className="seg" role="group" aria-label="View">
          <button type="button" className={`btn${mode === "stack" ? " primary" : ""}`} onClick={() => setMode("stack")}>By {seriesLabel}</button>
          <button type="button" className={`btn${mode === "total" ? " primary" : ""}`} onClick={() => setMode("total")}>Total + 7-day avg</button>
          <button type="button" className={`btn${mode === "cumulative" ? " primary" : ""}`} onClick={() => setMode("cumulative")}>Cumulative</button>
        </div>
      </div>
      <div className="trend-stats">
        <div><span>Total</span><b>{fmtUsd(sum)}</b></div>
        <div><span>Daily average</span><b>{fmtUsd(sum / n)}</b></div>
        <div><span>vs previous {shown.length} days</span><b className={change == null ? "" : change > 0 ? "bad-text" : "good-text"}>{change == null ? "-" : `${change > 0 ? "+" : ""}${(change * 100).toFixed(1)}%`}</b></div>
        <div><span>Peak day</span><b>{shown[peak] ? `${shown[peak].slice(5)} · ${money(totals[peak])}` : "-"}</b></div>
      </div>
      {mode === "stack" && <StackedBars labels={shown} series={view} height={height} showTotals={false} legend={false} />}
      {mode === "total" && <LineChart labels={shown} series={[{ key: "Daily total", values: totals }, { key: "7-day average", values: avg7 }]} height={height} />}
      {mode === "cumulative" && <LineChart labels={shown} series={[{ key: "Cumulative", values: cumulative }]} height={height} />}
      {mode === "stack" ? (
        <div className="legend interactive" aria-label="Click to hide or show; double-click to show only this one">
          {series.map((s, i) => (
            <button type="button" key={s.key} className={hidden.has(s.key) ? "off" : ""} onClick={() => toggle(s.key)} onDoubleClick={() => only(s.key)} title="Click: hide/show · Double-click: only this">
              <i style={{ background: colorFor(i, s.key) }} />{s.key}<b>{money(s.values.slice(start).reduce((a, b) => a + b, 0))}</b>
            </button>
          ))}
          {hidden.size > 0 && <button type="button" className="reset" onClick={() => setHidden(new Set())}>Show all</button>}
        </div>
      ) : null}
    </div>
  );
}
