/** The last n billing months (oldest first), ending with the current month, as yyyy-MM. */
export function monthsBack(n: number, now = new Date()) {
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (n - 1 - i), 1)).toISOString().slice(0, 7));
}

export const thisMonth = () => monthsBack(1)[0];
export const lastMonth = () => monthsBack(2)[0];

export function monthProgress(now = new Date()) {
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const elapsed = Math.max(1, now.getUTCDate() - 1);
  return { daysInMonth, elapsed, fraction: elapsed / daysInMonth };
}
