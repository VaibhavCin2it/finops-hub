import { DIMENSIONS, type ExplorerQuery } from "./detail";

export function parseExplorer(sp: Record<string, string | undefined>): ExplorerQuery {
  const gran = sp.gran === "day" ? "day" : "month";
  const range = Number(sp.range) || (gran === "day" ? 30 : 6);
  return {
    dim: sp.dim && (sp.dim in DIMENSIONS || sp.dim === "tag" || /^rule:[\w &().+-]{1,40}$/.test(sp.dim)) ? sp.dim : "service",
    tag: sp.tag?.slice(0, 64),
    gran,
    range: gran === "day" ? Math.min(90, Math.max(7, range)) : Math.min(12, Math.max(1, range)),
    metric: sp.metric === "effective" ? "effective" : "unblended",
    filterService: sp.service || undefined,
    filterAccount: sp.account || undefined,
  };
}
