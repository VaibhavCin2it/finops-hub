import { config, type SharedCost } from "./config";
import type { AllocRow } from "./detail";

export const UNALLOCATED = "(untagged)";

export type CcLine = { cc: string; name: string; direct: number; shared: Record<string, number>; total: number; glAccount: string; companyCode: string; owner: string; budget: number | null };
export type Allocation = {
  month: string; total: number; direct: number; sharedPools: { name: string; amount: number; method: string }[];
  unallocated: number; coverage: number | null; lines: CcLine[];
  untaggedByService: { key: string; cost: number }[]; untaggedByAccount: { key: string; cost: number }[];
};

const matches = (p: SharedCost, r: AllocRow) =>
  (p.services?.includes(r.service) ?? false) || (p.accounts?.includes(r.account) ?? false);

/** Splits one month's cost into cost centres: direct (tagged), shared pools (split by rule), and unallocated. Uses effective (amortized) cost. */
export function allocate(rows: AllocRow[], month: string): Allocation {
  const m = rows.filter((r) => r.month === month);
  const pools: SharedCost[] = [
    ...config.sharedCosts,
    { name: "Tax", method: "proportional" },
    { name: "Credits & discounts", method: "proportional" },
  ];
  const poolAmt = new Map<string, number>(pools.map((p) => [p.name, 0]));
  const direct = new Map<string, number>();
  const untaggedSvc = new Map<string, number>();
  const untaggedAcct = new Map<string, number>();
  let total = 0, unallocated = 0;

  for (const r of m) {
    const v = r.effective;
    total += v;
    const pool = r.charge === "Tax" ? "Tax" : r.charge === "Credits" ? "Credits & discounts" : config.sharedCosts.find((p) => matches(p, r))?.name;
    if (pool) { poolAmt.set(pool, (poolAmt.get(pool) ?? 0) + v); continue; }
    if (r.cc) { direct.set(r.cc, (direct.get(r.cc) ?? 0) + v); continue; }
    unallocated += v;
    untaggedSvc.set(r.service, (untaggedSvc.get(r.service) ?? 0) + v);
    untaggedAcct.set(r.account, (untaggedAcct.get(r.account) ?? 0) + v);
  }

  const ccs = [...new Set([...direct.keys(), ...Object.keys(config.costCentres)])].sort();
  const directTotal = [...direct.values()].reduce((t, v) => t + v, 0);
  const lines: CcLine[] = ccs.map((cc) => {
    const c = config.costCentres[cc] ?? {};
    return {
      cc, name: c.name ?? cc, direct: direct.get(cc) ?? 0, shared: {}, total: 0,
      glAccount: c.glAccount ?? config.defaultGlAccount, companyCode: c.companyCode ?? config.defaultCompanyCode,
      owner: c.owner ?? "", budget: c.monthlyBudget ?? null,
    };
  });

  for (const p of pools) {
    const amt = poolAmt.get(p.name) ?? 0;
    if (!amt || !lines.length) continue;
    let weights: number[];
    if (p.method === "fixed" && p.fixed) {
      weights = lines.map((l) => p.fixed?.[l.cc] ?? 0);
    } else if (p.method === "even") {
      weights = lines.map(() => 1);
    } else {
      weights = directTotal ? lines.map((l) => Math.max(0, l.direct)) : lines.map(() => 1);
    }
    const wsum = weights.reduce((t, w) => t + w, 0);
    if (!wsum) { unallocated += amt; continue; }
    lines.forEach((l, i) => { l.shared[p.name] = (amt * weights[i]) / wsum; });
  }
  for (const l of lines) l.total = l.direct + Object.values(l.shared).reduce((t, v) => t + v, 0);

  const top = (mp: Map<string, number>) => [...mp].map(([key, cost]) => ({ key, cost })).sort((a, b) => b.cost - a.cost);
  return {
    month, total, direct: directTotal, unallocated,
    sharedPools: pools.map((p) => ({ name: p.name, amount: poolAmt.get(p.name) ?? 0, method: p.method })).filter((p) => p.amount),
    coverage: total > 0 ? 1 - unallocated / total : null,
    lines: lines.sort((a, b) => b.total - a.total),
    untaggedByService: top(untaggedSvc), untaggedByAccount: top(untaggedAcct),
  };
}

export type JournalLine = { companyCode: string; glAccount: string; costCentre: string; description: string; debit: number; credit: number };

/** ERP journal: one debit per cost centre (plus unallocated), one balancing credit to the clearing account. */
export function journal(a: Allocation, clearingGl: string): JournalLine[] {
  const desc = `AWS cloud costs ${a.month}`;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const lines: JournalLine[] = a.lines.filter((l) => Math.abs(l.total) >= 0.005).map((l) => ({
    companyCode: l.companyCode, glAccount: l.glAccount, costCentre: l.cc, description: `${desc} - ${l.name}`, debit: r2(l.total), credit: 0,
  }));
  if (Math.abs(a.unallocated) >= 0.005) {
    lines.push({ companyCode: config.defaultCompanyCode, glAccount: config.defaultGlAccount, costCentre: "UNALLOCATED", description: `${desc} - untagged`, debit: r2(a.unallocated), credit: 0 });
  }
  const sum = r2(lines.reduce((t, l) => t + l.debit, 0));
  lines.push({ companyCode: config.defaultCompanyCode, glAccount: clearingGl, costCentre: "", description: `${desc} - AWS invoice clearing`, debit: 0, credit: sum });
  return lines;
}
