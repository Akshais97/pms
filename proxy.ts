import { NextResponse, type NextRequest } from "next/server";

/** Passes the requested path to server layouts so an expired session can return the user to the same page. */
export function proxy(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-pathname", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/w/:path*", "/agency/:path*"] };
