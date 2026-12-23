import { tagPolicy, scp, custodian } from "@/lib/policies";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const kind = new URL(request.url).searchParams.get("kind");
  const [body, name, type] =
    kind === "scp" ? [scp(), "finops-require-tags-scp.json", "application/json"]
      : kind === "custodian" ? [custodian(), "finops-tags.yml", "text/yaml"]
        : [tagPolicy(), "finops-tag-policy.json", "application/json"];
  return new Response(body, { headers: { "content-type": `${type}; charset=utf-8`, "content-disposition": `attachment; filename="${name}"` } });
}
