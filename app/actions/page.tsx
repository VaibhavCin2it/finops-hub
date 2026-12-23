import { getSession } from "@/lib/auth";
import { opportunities } from "@/lib/opportunities";
import { actionsStatus } from "@/lib/actions";
import { ActionCenter } from "../components/action-center";
import { Header, Notice, type PageProps } from "../components/ui";

export const dynamic = "force-dynamic";

export default async function Actions({ searchParams }: PageProps) {
  const sp = await searchParams;
  const demo = sp.demo === "1";
  const r = await opportunities({ demo, force: sp.refresh === "1" });
  return (
    <>
      <Header title="Action Center" sub="Every saving and governance task in one list: assign, track to done, and run the safe ones from here" path="/actions" demo={demo} updated={r.fetchedAt} />
      <main>
        {r.partial && <Notice tone="info">Some scans are still running or need setup; refresh in a minute for the full list.</Notice>}
        <ActionCenter items={r.items} actions={demo ? r.actions : actionsStatus((await getSession())?.role)} demo={demo} />
      </main>
    </>
  );
}
