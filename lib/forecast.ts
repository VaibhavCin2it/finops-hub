import { monthProgress, thisMonth } from "./periods";

/** Month-end forecast with an 80% interval: month to date + 7-day mean × days left, ± 1.28 σ √(days left). */
export function forecastWithInterval(daily: { day: string; cost: number }[]) {
  const month = thisMonth();
  const { daysInMonth, elapsed } = monthProgress();
  const tot = new Map<string, number>();
  for (const d of daily) tot.set(d.day, (tot.get(d.day) ?? 0) + d.cost);
  const days = [...tot].sort((a, b) => a[0].localeCompare(b[0]));
  const mtd = days.filter(([d]) => d.startsWith(month)).reduce((t, [, v]) => t + v, 0);
  const last14 = days.slice(-14).map(([, v]) => v);
  const last7 = last14.slice(-7);
  const mean = last7.length ? last7.reduce((t, v) => t + v, 0) / last7.length : 0;
  const m14 = last14.length ? last14.reduce((t, v) => t + v, 0) / last14.length : 0;
  const sd = last14.length > 1 ? Math.sqrt(last14.reduce((t, v) => t + (v - m14) ** 2, 0) / (last14.length - 1)) : 0;
  const left = Math.max(0, daysInMonth - elapsed);
  const forecast = mtd + mean * left;
  const half = 1.2816 * sd * Math.sqrt(left);
  // Cumulative actuals by day of month for a burn chart
  const cumulative: number[] = [];
  let acc = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${month}-${String(d).padStart(2, "0")}`;
    if (d <= elapsed) { acc += tot.get(key) ?? 0; cumulative.push(acc); }
  }
  return { month, mtd, forecast, low: Math.max(mtd, forecast - half), high: forecast + half, dailyMean: mean, daysLeft: left, daysInMonth, elapsed, cumulative };
}
