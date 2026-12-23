import { config } from "./config";

/**
 * Rule-based dimensions (like Flexera's RBDs): group accounts and services into business views such as
 * Customer, Business unit or Environment. Defined in finops.config.json → "dimensions". First matching rule wins.
 */
export type DimRule = { value: string; accounts?: string[]; services?: string[]; accountNameMatches?: string };
export type Dimension = { name: string; rules: DimRule[]; default?: string };

const DEMO_DIMENSIONS: Dimension[] = [
  { name: "Customer", default: "Unassigned", rules: [
    { value: "Retail customer", accounts: ["100000000001", "100000000002"] },
    { value: "Analytics customer", accounts: ["100000000003"] },
    { value: "Internal", accounts: ["100000000004"] },
  ] },
  { name: "Workload", default: "Applications", rules: [
    { value: "AI & ML", services: ["AmazonBedrock", "AmazonSageMaker"] },
    { value: "Data", services: ["AmazonRDS", "AmazonDynamoDB", "AmazonS3"] },
    { value: "Network", services: ["AmazonVPC", "AWSDataTransfer", "AmazonCloudFront"] },
  ] },
];

export function dimensions(demo = false): Dimension[] {
  return demo ? DEMO_DIMENSIONS : config.dimensions;
}

export function findDimension(name: string | undefined, demo = false): Dimension | undefined {
  const all = dimensions(demo);
  return all.find((d) => d.name === name) ?? all[0];
}

function ruleAccounts(r: DimRule, names: Record<string, string>): string[] {
  const ids = [...(r.accounts ?? [])];
  if (r.accountNameMatches) {
    let re: RegExp | null = null;
    try { re = new RegExp(r.accountNameMatches, "i"); } catch { re = null; }
    if (re) for (const [id, n] of Object.entries(names)) if (re.test(n)) ids.push(id);
  }
  return ids;
}

/** Compile a dimension into a fast (account, service) → value function. */
export function compileDim(d: Dimension, names: Record<string, string> = {}): (account: string, service: string) => string {
  const all = { ...accountNames(), ...names };
  const rules = d.rules.map((r) => ({
    value: r.value,
    accts: r.accounts || r.accountNameMatches ? new Set(ruleAccounts(r, all)) : null,
    svcs: r.services?.length ? new Set(r.services) : null,
  })).filter((r) => r.accts || r.svcs);
  const def = d.default ?? "Unassigned";
  return (account, service) => {
    for (const r of rules) {
      if (r.accts && !r.accts.has(account)) continue;
      if (r.svcs && !r.svcs.has(service)) continue;
      return r.value;
    }
    return def;
  };
}

const accountNames = () => Object.fromEntries(Object.entries(config.accounts).map(([id, a]) => [id, a.name ?? id]));
const sqlList = (xs: string[]) => xs.map((x) => `'${x.replace(/[^\w\-.:/ ]/g, "")}'`).join(", ");
const sqlText = (s: string) => `'${s.replace(/'/g, "''").replace(/[^\w\-.:/ &()'+,]/g, "")}'`;

/** The same rules as a SQL CASE over CUR 2.0 columns (works on both bill tables). */
export function dimSql(d: Dimension): string {
  const names = accountNames();
  const whens = d.rules.map((r) => {
    const conds: string[] = [];
    if (r.accounts || r.accountNameMatches) {
      const ids = ruleAccounts(r, names);
      conds.push(ids.length ? `line_item_usage_account_id IN (${sqlList(ids)})` : "false");
    }
    if (r.services?.length) conds.push(`line_item_product_code IN (${sqlList(r.services)})`);
    return conds.length ? `WHEN ${conds.join(" AND ")} THEN ${sqlText(r.value)}` : "";
  }).filter(Boolean);
  return whens.length ? `CASE ${whens.join(" ")} ELSE ${sqlText(d.default ?? "Unassigned")} END` : sqlText(d.default ?? "Unassigned");
}

/** Markup (%) for a billing-centre value, from config.billing. */
export function markupFor(value: string, demo = false): number {
  if (demo) return value === "Internal" ? 0 : value === "Retail customer" ? 12 : 8;
  return config.billing.markupPct[value] ?? config.billing.defaultMarkupPct;
}
