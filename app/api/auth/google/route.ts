import { NextResponse, type NextRequest } from "next/server";
import { OAUTH_COOKIE, authorizeUrl, challengeFor, googleEnabled, newState, newVerifier, safeNext } from "@/lib/server/oauth";

/** Start Google sign-in. Redirects to Supabase, which redirects to Google. */
export async function GET(req: NextRequest) {
  const origin = process.env.PORTAL_ORIGIN ?? req.nextUrl.origin;
  if (!(await googleEnabled())) return NextResponse.redirect(`${origin}/?login=google_unavailable`, 303);
  const verifier = newVerifier(), state = newState();
  const remember = req.nextUrl.searchParams.get("remember") === "1";
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  const res = NextResponse.redirect(authorizeUrl(origin, state, challengeFor(verifier)), 303);
  const https = origin.startsWith("https:");
  res.cookies.set(OAUTH_COOKIE, JSON.stringify({ v: verifier, s: state, r: remember, n: next }), { httpOnly: true, sameSite: "lax", secure: https, path: "/api/auth", maxAge: 600 });
  return res;
}
