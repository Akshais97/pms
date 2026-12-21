import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { route } from "@/lib/server/http";
import { ACCESS_COOKIE, clearRefreshCookie, revokeSession } from "@/lib/server/auth";

export const POST = route(async (req) => {
  const jar = await cookies();
  const at = jar.get(ACCESS_COOKIE)?.value;
  if (at) await revokeSession(at);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ACCESS_COOKIE, "", { path: "/", maxAge: 0 });
  clearRefreshCookie(res, req, true);
  clearRefreshCookie(res, req, false);
  return res;
});
