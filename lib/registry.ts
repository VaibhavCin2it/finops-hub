import "server-only";
import { config } from "./config";
import { getCosts, type CostData } from "./costs";
import { analyse } from "./analytics";
import { billingSources, knownAccounts, roleCheck, hasBillExport, hubAccount, mgmtHasData, errText, type RoleCheck } from "./aws";
import { orgInfo, maskEmail, showFullEmails, type OrgInfo } from "./org";
import { within } from "./within";
import { DEMO_ACCOUNTS } from "./demo";

export type Check = "ok" | "missing" | "unknown";
export type RegistryRow = {
  id: string; name: string; email: string; group: string; status: string; joined?: string;
  /** Where its cost data comes from: its own export, the organization export, or nowhere yet. */
  billing: { state: Check; via?: string; note?: string };
  /** FinOpsAthenaRole for scans (waste, tags, rightsizing). */
  role: { state: Check; note?: string };
  isHub: boolean; isManagement: boolean; inOrg: boolean;
  mtd: number; forecast: number; last: number; budget: number | null; trend: number[]; topService?: string;
};
export type Registry = { orgExport?: "live" | "pending" | "none"; rows: RegistryRow[]; org: OrgInfo; hub?: string; sources: { accountId: string; name: string; scope: string }[]; fullEmails: boolean; data: CostData; error?: string };

const toCheck = (c: RoleCheck | null | undefined): Check => (c == null ? "unknown" : c.ok ? "ok" : "missing");

/** One row per AWS account the hub knows: config, the organization and the bill, with connection status and spend. */
export async function accountRegistry(opts: { demo?: boolean; force?: boolean } = {}): Promise<Registry> {
  const data = await getCosts(opts);
  const a = analyse(data);
  const byId = new Map(a.accounts.map((x) => [x.id, x]));
  const fullEmails = showFullEmails();

  if (opts.demo) {
    const demoExtra = [
      { id: "100000000005", name: "Customer A (not connected)" },
      { id: "100000000006", name: "Marketplace" },
    ];
    const rows: RegistryRow[] = [...DEMO_ACCOUNTS, ...demoExtra].map((d, i) => {
      const s = byId.get(d.id);
      const connected = !!s;
      return {
        id: d.id, name: s?.name ?? d.name, email: maskEmail(`${d.name.toLowerCase().replace(/[^a-z]/g, "")}@example.com`),
        group: i < 2 ? "Platform" : i < 4 ? "Data" : "Customers", status: "ACTIVE", joined: "2024-03-01",
        billing: connected ? { state: "ok", via: "Organization export" } : { state: "missing", note: "No spend in the organization export yet" },
        role: { state: i === 4 ? "missing" : "ok", note: i === 4 ? "FinOpsAthenaRole not deployed" : undefined },
        isHub: i === 0, isManagement: i === 0, inOrg: true,
        mtd: s?.mtd ?? 0, forecast: s?.forecast ?? 0, last: s?.last ?? 0, budget: s?.budget ?? null,
        trend: s ? s.trend.map((t) => t.cost) : [], topService: s?.services[0]?.service,
      };
    });
    const orgAccounts = rows.map((r) => ({ id: r.id, name: r.name, email: r.email, status: "ACTIVE", joined: r.joined }));
    return { rows, org: { orgId: "o-demo12345", managementAccountId: "100000000001", accounts: orgAccounts }, hub: "100000000001", sources: [{ accountId: "100000000001", name: "Organization (management account)", scope: "organization" }], fullEmails: false, data, orgExport: "live" };
  }

  let error: string | undefined;
  const [org, sources, ids, hub] = await Promise.all([
    within(orgInfo(opts.force), 8000).then((o) => o ?? { accounts: [], describeError: "Organization lookup timed out; refresh in a minute." }),
    within(billingSources(opts.force), 15000).then((s) => s ?? []).catch((e) => { error = errText(e); return []; }),
    knownAccounts().catch(() => [] as string[]),
    hubAccount().catch(() => undefined),
  ]);
  for (const id of data.monthly.map((r) => r.account)) if (!ids.includes(id)) ids.push(id);

  const orgById = new Map(org.accounts.map((x) => [x.id, x]));
  const mgmtId = org.managementAccountId;
  const mgmtExport = mgmtId ? await within(hasBillExport(mgmtId, opts.force), 8000) : undefined;
  const mgmtLive = mgmtId && mgmtExport?.ok ? !!(await within(mgmtHasData(mgmtId), 12000)) : false;
  const orgExport: Registry["orgExport"] = mgmtLive ? "live" : mgmtExport?.ok ? "pending" : "none";
  const orgSource = sources.find((s) => s.scope === "organization");
  const sourceOf = new Map<string, string>();
  for (const s of data.sources) for (const acct of s.accounts ?? []) sourceOf.set(acct, s.accountId);

  const checks = await Promise.all(ids.map(async (id) => {
    const [role, bill] = await Promise.all([within(roleCheck(id, opts.force), 6000), within(hasBillExport(id, opts.force), 8000)]);
    return [id, role, bill] as const;
  }));

  const rows: RegistryRow[] = checks.map(([id, role, bill]) => {
    const cfg = config.accounts[id] ?? {};
    const o = orgById.get(id);
    const s = byId.get(id);
    const src = sourceOf.get(id);
    const email = cfg.email || o?.email || "";
    const inOrg = !!o || id === hub || id === org.managementAccountId;
    let billing: RegistryRow["billing"];
    if (src) billing = { state: "ok", via: src === id ? "Own export" : orgSource && src === orgSource.accountId ? "Organization export" : `Export in ${config.accounts[src]?.name ?? src}` };
    else if (bill?.ok) billing = { state: "ok", via: "Own export", note: "Export set up; data arrives within 24 hours" };
    else if (orgExport === "pending" && inOrg) billing = { state: "unknown", via: "Organization export", note: "The management account's export is set up; its first data (covering this account) arrives within 24 hours" };
    else if (orgSource && inOrg) billing = { state: "ok", via: "Organization export", note: "No spend this period" };
    else billing = { state: "missing", note: bill?.error ?? "Not checked yet" };
    return {
      id, name: cfg.name ?? o?.name ?? data.billNames[id] ?? id,
      email: fullEmails ? email : maskEmail(email),
      group: cfg.group ?? "", status: o?.status ?? "ACTIVE", joined: o?.joined,
      billing, role: { state: toCheck(role), note: role?.ok ? undefined : role?.error ?? "Check timed out" },
      isHub: id === hub, isManagement: id === org.managementAccountId, inOrg,
      mtd: s?.mtd ?? 0, forecast: s?.forecast ?? 0, last: s?.last ?? 0, budget: s?.budget ?? cfg.monthlyBudget ?? null,
      trend: s ? s.trend.map((t) => t.cost) : [], topService: s?.services[0]?.service,
    };
  }).filter((r) => !config.accounts[r.id]?.hidden);
  rows.sort((x, y) => y.mtd - x.mtd || x.name.localeCompare(y.name));
  return { rows, org, hub, sources, fullEmails, data, error, orgExport };
}
