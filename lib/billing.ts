import type { CostData } from "./costs";
import { accountName } from "./costs";
import { analyse, chargeGroup } from "./analytics";
import { config } from "./config";
import { compileDim, markupFor, type Dimension } from "./dimensions";

export type CentreLine = { account: string; accountName: string; service: string; cost: number };
export type Centre = {
  value: string; accounts: { id: string; name: string; cost: number }[]; services: { service: string; cost: number }[];
  usage: number; credits: number; tax: number; base: number; markupPct: number; markup: number; rebill: number;
  last: number; forecast: number | null; lines: CentreLine[];
};

const settings = (demo: boolean) => (demo ? { includeTax: false, includeCredits: true } : config.billing);

/** Billing centres for one month: cost per dimension value, with markup for rebilling. */
export function billingCentres(data: CostData, dim: Dimension, month: string, demo: boolean) {
  const of = compileDim(dim, data.billNames);
  const s = settings(demo);
  const a = analyse(data);
  const prevMonth = (() => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); })();
  const map = new Map<string, Centre>();
  const get = (v: string) => {
    let c = map.get(v);
    if (!c) map.set(v, (c = { value: v, accounts: [], services: [], usage: 0, credits: 0, tax: 0, base: 0, markupPct: markupFor(v, demo), markup: 0, rebill: 0, last: 0, forecast: null, lines: [] }));
    return c;
  };
  const acctCost = new Map<string, Map<string, number>>();
  const svcCost = new Map<string, Map<string, number>>();
  const lineMap = new Map<string, CentreLine>();
  const accountMtd = new Map<string, number>();

  for (const r of data.monthly) {
    if (r.month !== month && r.month !== prevMonth) continue;
    const v = of(r.account, r.service);
    const c = get(v);
    const g = chargeGroup(r.type);
    const counts = g === "Tax" ? s.includeTax : g === "Credits & discounts" ? s.includeCredits : true;
    if (r.month === prevMonth) { if (counts) c.last += r.cost; continue; }
    if (g === "Tax") c.tax += r.cost;
    else if (g === "Credits & discounts") c.credits += r.cost;
    else c.usage += r.cost;
    accountMtd.set(r.account, (accountMtd.get(r.account) ?? 0) + r.cost);
    if (!counts) continue;
    const am = acctCost.get(v) ?? new Map(); am.set(r.account, (am.get(r.account) ?? 0) + r.cost); acctCost.set(v, am);
    const sm = svcCost.get(v) ?? new Map(); sm.set(r.service, (sm.get(r.service) ?? 0) + r.cost); svcCost.set(v, sm);
    const lk = `${v}|${r.account}|${r.service}`;
    const l = lineMap.get(lk) ?? { account: r.account, accountName: accountName(data, r.account), service: r.service, cost: 0 };
    l.cost += r.cost; lineMap.set(lk, l);
  }
  for (const [k, l] of lineMap) get(k.split("|")[0]).lines.push(l);
  for (const c of map.values()) {
    c.base = c.usage + (s.includeCredits ? c.credits : 0) + (s.includeTax ? c.tax : 0);
    // Markup applies to usage, fees and commitments, never to tax; credits reduce it.
    const markable = c.usage + (s.includeCredits ? c.credits : 0);
    c.markup = Math.max(0, markable) * (c.markupPct / 100);
    c.rebill = c.base + c.markup;
    c.accounts = [...(acctCost.get(c.value) ?? new Map<string, number>())].map(([id, cost]) => ({ id, name: accountName(data, id), cost })).sort((x, y) => y.cost - x.cost);
    c.services = [...(svcCost.get(c.value) ?? new Map<string, number>())].map(([service, cost]) => ({ service, cost })).sort((x, y) => y.cost - x.cost);
    c.lines.sort((x, y) => y.cost - x.cost);
    if (month === a.thisMonth) {
      // Forecast: each account's forecast, shared by this centre's part of the account's month to date.
      c.forecast = c.accounts.reduce((t, x) => {
        const acct = a.accounts.find((y) => y.id === x.id);
        const mtd = accountMtd.get(x.id) ?? 0;
        return t + (acct && mtd ? acct.forecast * (x.cost / mtd) : x.cost);
      }, 0);
    }
  }
  const centres = [...map.values()].filter((c) => Math.abs(c.base) > 0.005 || Math.abs(c.last) > 0.005).sort((x, y) => y.base - x.base);
  return { centres, prevMonth, settings: s };
}

/** Monthly base cost per billing centre, for a trend chart. */
export function centreTrend(data: CostData, dim: Dimension, months: string[], demo: boolean) {
  const of = compileDim(dim, data.billNames);
  const s = settings(demo);
  const rows: { period: string; key: string; cost: number }[] = [];
  for (const r of data.monthly) {
    if (!months.includes(r.month)) continue;
    const g = chargeGroup(r.type);
    if ((g === "Tax" && !s.includeTax) || (g === "Credits & discounts" && !s.includeCredits)) continue;
    rows.push({ period: r.month, key: of(r.account, r.service), cost: r.cost });
  }
  return rows;
}
