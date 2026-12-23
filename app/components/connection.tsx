import type { RegistryRow, Check } from "@/lib/registry";
import { Status, type Tone } from "./ui";

const TONE: Record<Check, Tone> = { ok: "good", missing: "warn", unknown: "neutral" };

export function Connection({ r }: { r: RegistryRow }) {
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      <span title={r.billing.note ?? r.billing.via}><Status tone={TONE[r.billing.state]}>{r.billing.state === "ok" ? `Cost: ${r.billing.via}` : r.billing.via ? `Cost: ${r.billing.via} (arriving)` : "Cost: not connected"}</Status></span>
      <span title={r.role.note}><Status tone={TONE[r.role.state]}>{r.role.state === "ok" ? "Scans: on" : "Scans: no role"}</Status></span>
    </div>
  );
}

