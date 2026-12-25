import { NextResponse, type NextRequest } from "next/server";
import { loadPortalUser, revokeSession, writeSessionCookies, clearRefreshCookie } from "@/lib/server/auth";
import { OAUTH_COOKIE, exchangeCode, safeNext } from "@/lib/server/oauth";

/** Finish Google sign-in: check state, exchange the code server-side, and allow only existing portal users. */
export async function GET(req: NextRequest) {
  const origin = process.env.PORTAL_ORIGIN ?? req.nextUrl.origin;
  const fail = (why: string) => {
    const res = NextResponse.redirect(`${origin}/?login=${why}`, 303);
    res.cookies.set(OAUTH_COOKIE, "", { path: "/api/auth", maxAge: 0 });
    return res;
  };
  let saved: { v?: string; s?: string; r?: boolean; n?: string } = {};
  try { saved = JSON.parse(req.cookies.get(OAUTH_COOKIE)?.value ?? "{}"); } catch { saved = {}; }
  const sp = req.nextUrl.searchParams;
  if (sp.get("error")) return fail("google_cancelled");
  const code = sp.get("code");
  if (!code || !saved.v || !saved.s || sp.get("s") !== saved.s) return fail("google_failed");
  const session = await exchangeCode(code, saved.v).catch(() => null);
  if (!session) return fail("google_failed");
  const user = await loadPortalUser(session.uid);
  if (!user) {
    // A Google account with no portal invitation: end that session, give no access.
    await revokeSession(session.access);
    return fail("no_access");
  }
  const res = NextResponse.redirect(`${origin}${safeNext(saved.n)}`, 303);
  res.cookies.set(OAUTH_COOKIE, "", { path: "/api/auth", maxAge: 0 });
  clearRefreshCookie(res, req, !saved.r);
  writeSessionCookies(res, req, session, !!saved.r);
  return res;
}
