import raw from "../finops.config.json";
import type { Dimension } from "./dimensions";

export type BillingSource = { accountId: string; name?: string };
export type AccountSettings = { name?: string; owner?: string; email?: string; group?: string; monthlyBudget?: number; hidden?: boolean; github?: string[] };
export type OrganizationSettings = { managementAccountId?: string; scanAllAccounts?: boolean; showEmails?: "always" | "withPassword" | "never" };
export type SharedCost = { name: string; services?: string[]; accounts?: string[]; method: "even" | "proportional" | "fixed"; fixed?: Record<string, number> };
export type CostCentre = { name?: string; glAccount?: string; companyCode?: string; owner?: string; monthlyBudget?: number };
export type UnitMetric = { name: string; unit: string; accounts?: string[]; services?: string[]; volumes: Record<string, number> };
export type KpiTargets = {
  allocationCoverage: number; tagCompliance: number; forecastAccuracy: number;
  commitmentCoverageMin: number; commitmentCoverageMax: number; commitmentUtilisation: number;
  effectiveSavingsRate: number; wastePct: number; openAnomalies: number;
};

type Raw = Record<string, unknown>;
const r = raw as unknown as Raw;
const get = <T,>(k: string, d: T): T => (r[k] === undefined || r[k] === null ? d : (r[k] as T));
const clean = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== "")) as T;

const alloc = get<{ tagKey?: string; sharedCosts?: SharedCost[] }>("allocation", {});

// Everything you can change lives in finops.config.json. Edit it on GitHub and Amplify redeploys.
export const config = {
  billingSources: get<BillingSource[]>("billingSources", []),
  athenaRegion: get("athenaRegion", "us-east-1"),
  monthsToShow: get("monthsToShow", 6),
  cacheMinutes: get("cacheMinutes", 60),
  dashboardUrl: get("dashboardUrl", ""),
  accounts: Object.fromEntries(
    Object.entries(get<Record<string, AccountSettings>>("accounts", {})).map(([id, a]) => [id, clean(a)])
  ) as Record<string, AccountSettings>,
  /** AWS Organizations: the management account is found automatically; set managementAccountId only to override. */
  organization: {
    scanAllAccounts: true, showEmails: "withPassword",
    ...clean(get<OrganizationSettings>("organization", {})),
  } as Required<Pick<OrganizationSettings, "scanAllAccounts" | "showEmails">> & OrganizationSettings,
  /** Extra member accounts (with FinOpsAthenaRole) to scan for waste, tags and recommendations. */
  scanAccounts: get<string[]>("scanAccounts", []),
  /** Regions to scan. Empty = every region that appears in the bill. */
  scanRegions: get<string[]>("scanRegions", []),
  allocationTag: alloc.tagKey ?? "CostCentre",
  sharedCosts: alloc.sharedCosts ?? [],
  costCentres: Object.fromEntries(
    Object.entries(get<Record<string, CostCentre>>("costCentres", {})).map(([id, c]) => [id, clean(c)])
  ) as Record<string, CostCentre>,
  defaultGlAccount: get("defaultGlAccount", "6999"),
  defaultCompanyCode: get("defaultCompanyCode", "1000"),
  clearingGlAccount: get("clearingGlAccount", "2100"),
  mandatoryTags: get<string[]>("mandatoryTags", ["CostCentre", "Owner", "Environment", "Application", "Project"]),
  environmentTag: get("environmentTag", "Environment"),
  nonProdValues: get<string[]>("nonProdValues", ["dev", "test", "staging", "sandbox", "nonprod"]).map((v) => v.toLowerCase()),
  scheduleTag: get("scheduleTag", "Schedule"),
  scheduleValue: get("scheduleValue", "office-hours"),
  unitMetrics: get<UnitMetric[]>("unitMetrics", []),
  kpiTargets: {
    allocationCoverage: 0.8, tagCompliance: 0.9, forecastAccuracy: 0.95, commitmentCoverageMin: 0.7,
    commitmentCoverageMax: 0.85, commitmentUtilisation: 0.95, effectiveSavingsRate: 0.15, wastePct: 0.1, openAnomalies: 0,
    ...get<Partial<KpiTargets>>("kpiTargets", {}),
  } as KpiTargets,
  /** Rule-based dimensions (Customer, Business unit, …), used by Cost Explorer and Billing centres. */
  dimensions: get<Dimension[]>("dimensions", []).filter((d) => d && d.name && Array.isArray(d.rules)),
  /** Rebilling: which dimension makes the billing centres, and the markup (%) per centre. */
  billing: {
    dimension: "Customer", defaultMarkupPct: 0, includeTax: false, includeCredits: true,
    ...get<{ dimension?: string; defaultMarkupPct?: number; includeTax?: boolean; includeCredits?: boolean }>("billing", {}),
    markupPct: get<{ markupPct?: Record<string, number> }>("billing", {}).markupPct ?? {},
  },
  actionsEnabledInConfig: get<{ enabled?: boolean }>("actions", {}).enabled === true,
};
