import type { DaySvcRow } from "./costs";

export type Severity = "critical" | "serious" | "warning";
export type Anomaly = { day: string; service: string; cost: number; expected: number; impact: number; account: string; severity: Severity; open: boolean };

const dayList = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = new Date(from + "T00:00:00Z"); d <= new Date(to + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
};

/**
 * Service-level anomaly detection: a day is anomalous when its cost is far above the previous 14 days
 * (mean + 3 standard deviations) and the jump is material (>= $10 and >= 25%).
 */
export function detectAnomalies(rows: DaySvcRow[], accountName: (id: string) => string): Anomaly[] {
  if (!rows.length) return [];
  const days = dayList(rows.reduce((m, r) => (r.day < m ? r.day : m), rows[0].day), rows.reduce((m, r) => (r.day > m ? r.day : m), rows[0].day));
  const bySvc = new Map<string, Map<string, number>>();
  const byKey = new Map<string, Map<string, number>>(); // service|day -> account -> cost
  for (const r of rows) {
    if (!bySvc.has(r.service)) bySvc.set(r.service, new Map());
    const s = bySvc.get(r.service)!;
    s.set(r.day, (s.get(r.day) ?? 0) + r.cost);
    const k = r.service + "|" + r.day;
    if (!byKey.has(k)) byKey.set(k, new Map());
    byKey.get(k)!.set(r.account, (byKey.get(k)!.get(r.account) ?? 0) + r.cost);
  }
  const lastDay = days[days.length - 1];
  const openFrom = new Date(new Date(lastDay + "T00:00:00Z").getTime() - 7 * 864e5).toISOString().slice(0, 10);
  const out: Anomaly[] = [];
  for (const [service, s] of bySvc) {
    const series = days.map((d) => s.get(d) ?? 0);
    for (let i = 14; i < series.length; i++) {
      const prev = series.slice(i - 14, i);
      const mean = prev.reduce((t, v) => t + v, 0) / prev.length;
      const sd = Math.sqrt(prev.reduce((t, v) => t + (v - mean) ** 2, 0) / prev.length);
      const c = series[i];
      if (c > mean + 3 * sd && c - mean >= Math.max(10, mean * 0.25)) {
        const accts = byKey.get(service + "|" + days[i]) ?? new Map();
        const top = [...accts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
        const impact = c - mean;
        out.push({
          day: days[i], service, cost: c, expected: mean, impact, account: top ? accountName(top) : "-",
          severity: impact >= 500 ? "critical" : impact >= 100 ? "serious" : "warning", open: days[i] >= openFrom,
        });
      }
    }
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || b.impact - a.impact);
}

/** Backtest of the forecast method on last month: forecast made on day 15 vs the actual month total. */
export function forecastAccuracy(daily: { day: string; cost: number }[]): { forecast: number; actual: number; accuracy: number; month: string } | null {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const month = start.toISOString().slice(0, 7);
  const dim = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  const tot = new Map<string, number>();
  for (const d of daily) if (d.day.startsWith(month)) tot.set(d.day, (tot.get(d.day) ?? 0) + d.cost);
  if (tot.size < dim - 2) return null;
  const v = (n: number) => tot.get(`${month}-${String(n).padStart(2, "0")}`) ?? 0;
  let mtd = 0;
  for (let i = 1; i <= 14; i++) mtd += v(i);
  let last7 = 0;
  for (let i = 8; i <= 14; i++) last7 += v(i);
  const forecast = mtd + (last7 / 7) * (dim - 14);
  const actual = [...tot.values()].reduce((t, x) => t + x, 0);
  if (actual <= 0) return null;
  return { forecast, actual, accuracy: Math.max(0, 1 - Math.abs(forecast - actual) / actual), month };
}
