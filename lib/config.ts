import raw from "../finops.config.json";

export type BillingSource = { accountId: string; name?: string };
export type AccountSettings = { name?: string; owner?: string; monthlyBudget?: number; hidden?: boolean; github?: string[] };

type Config = {
  billingSources: BillingSource[];
  athenaRegion: string;
  monthsToShow: number;
  cacheMinutes: number;
  accounts: Record<string, AccountSettings>;
  dashboardUrl: string;
};

// Everything you can change lives in finops.config.json. Edit it on GitHub and Amplify redeploys.
export const config: Config = {
  billingSources: raw.billingSources ?? [],
  athenaRegion: raw.athenaRegion ?? "us-east-1",
  monthsToShow: raw.monthsToShow ?? 6,
  cacheMinutes: raw.cacheMinutes ?? 60,
  accounts: Object.fromEntries(
    Object.entries((raw.accounts ?? {}) as unknown as Record<string, Omit<AccountSettings, "monthlyBudget"> & { monthlyBudget?: number | null }>).map(([id, a]) => [
      id,
      { ...a, monthlyBudget: a.monthlyBudget ?? undefined, owner: a.owner || undefined },
    ])
  ),
  dashboardUrl: (raw as { dashboardUrl?: string }).dashboardUrl ?? "",
};
