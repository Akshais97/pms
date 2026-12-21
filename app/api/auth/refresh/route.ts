import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { route } from "@/lib/server/http";
import { readRefreshCookie, refreshSession, writeSessionCookies } from "@/lib/server/auth";
import { unauthorized } from "@/lib/server/errors";

export const POST = route(async (req) => {
  const current = readRefreshCookie(await cookies());
  if (!current) throw unauthorized();
  const s = await refreshSession(current.token);
  if (!s) throw unauthorized();
  const res = NextResponse.json({ ok: true });
  writeSessionCookies(res, req, s, current.remember);
  return res;
});
