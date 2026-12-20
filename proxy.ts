import { NextResponse, type NextRequest } from "next/server";

// Optional password prompt. Set FINOPS_DASHBOARD_PASSWORD in Amplify's environment variables
// (then redeploy) to require it. Username can be anything. Unset = public dashboard.
export function proxy(request: NextRequest) {
  const password = process.env.FINOPS_DASHBOARD_PASSWORD;
  if (!password) return NextResponse.next();

  const header = request.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const decoded = atob(header.slice(6));
    const given = decoded.slice(decoded.indexOf(":") + 1);
    if (given === password) return NextResponse.next();
  }
  return new NextResponse("Password required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="FinOps Hub", charset="UTF-8"' },
  });
}

export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico).*)" };
