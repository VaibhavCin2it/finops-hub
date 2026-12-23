import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Read at build time and baked into server code only (used by proxy.ts).
  // Leave FINOPS_DASHBOARD_PASSWORD unset in Amplify for a public dashboard.
  env: {
    FINOPS_DASHBOARD_PASSWORD: process.env.FINOPS_DASHBOARD_PASSWORD ?? "",
    // Opt-in actions password (server-only; used by lib/actions.ts). Unset = actions stay off.
    FINOPS_ACTIONS_PASSWORD: process.env.FINOPS_ACTIONS_PASSWORD ?? "",
  },
};

export default nextConfig;
