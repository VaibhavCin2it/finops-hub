import { plannerData } from "@/lib/planner";
import { Planner } from "../components/planner";
import { Header, Notice, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function PlannerPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const p = await plannerData({ demo, force: sp.refresh === "1" });
  return (
    <>
      <Header title="Savings Plan planner" sub="What-if: drag the commitment and discount to see coverage, utilisation and the net saving before you buy" path="/planner" demo={demo} />
      <main>
        {!p.status.available && <Notice tone="info">{p.status.error ?? "Needs the detailed bill export."}</Notice>}
        {p.days.length >= 7 ? <Planner {...p} /> : <Notice tone="info">The planner needs at least 7 days of detailed bill data{p.days.length ? ` (${p.days.length} so far)` : ""}. Try it with <a href="/planner?demo=1">demo data</a>.</Notice>}
      </main>
    </>
  );
}
