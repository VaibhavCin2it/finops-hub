import raw from "../finops.config.json";

export type BillingSource = { accountId: string; name?: string };
export type AccountSettings = { name?: string; owner?: string; monthlyBudget?: number; hidden?: boolean };

type Config = {
  billingSources: BillingSource[];
  athenaRegion: string;
  monthsToShow: number;
  cacheMinutes: number;
  accounts: Record<string, AccountSettings>;
};

// Everything you can change lives in finops.config.json. Edit it on GitHub and Amplify redeploys.
export const config: Config = {
  billingSources: raw.billingSources ?? [],
  athenaRegion: raw.athenaRegion ?? "us-east-1",
  monthsToShow: raw.monthsToShow ?? 6,
  cacheMinutes: raw.cacheMinutes ?? 60,
  accounts: (raw.accounts ?? {}) as Record<string, AccountSettings>,
};
