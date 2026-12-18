import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { route } from "@/lib/server/http";
import { ACCESS_COOKIE, REFRESH_COOKIE, cookieOptions, refreshSession } from "@/lib/server/auth";
import { unauthorized } from "@/lib/server/errors";

export const POST = route(async (req) => {
  const jar = await cookies();
  const rt = jar.get(REFRESH_COOKIE)?.value;
  if (!rt) throw unauthorized();
  const s = await refreshSession(rt);
  if (!s) throw unauthorized();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ACCESS_COOKIE, s.access, cookieOptions(s.expiresIn, req));
  res.cookies.set(REFRESH_COOKIE, s.refresh, cookieOptions(60 * 60 * 24 * 14, req));
  return res;
});
