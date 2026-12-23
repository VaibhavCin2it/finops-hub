import { clearCookie } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return new Response(null, { status: 303, headers: { location: new URL("/login?signedout=1", request.url).toString(), "set-cookie": clearCookie(), "cache-control": "no-store" } });
}
