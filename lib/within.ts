/** Resolve with the promise's value, or null if it takes longer than `ms` (the work keeps running and fills the cache). */
export function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

/** Group a list of time rows into chart series: top-N keys plus "Everything else". */
export function toSeries(rows: { period: string; key: string; cost: number }[], periods: string[], n = 6) {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.key, (totals.get(r.key) ?? 0) + r.cost);
  const top = [...totals].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
  const idx = new Map(periods.map((p, i) => [p, i]));
  const series = [...top, "Everything else"].map((key) => ({ key, values: periods.map(() => 0) }));
  for (const r of rows) {
    const i = idx.get(r.period);
    if (i === undefined) continue;
    const k = top.indexOf(r.key);
    series[k === -1 ? top.length : k].values[i] += r.cost;
  }
  return { series: series.filter((s) => s.values.some((v) => v !== 0)), totals, top };
}

export function lastDays(n: number, endExclusive = new Date()) {
  const out: string[] = [];
  const end = Date.UTC(endExclusive.getUTCFullYear(), endExclusive.getUTCMonth(), endExclusive.getUTCDate());
  for (let i = n; i >= 1; i--) out.push(new Date(end - i * 864e5).toISOString().slice(0, 10));
  return out;
}
