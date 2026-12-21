import { NextResponse } from "next/server";
import { z } from "zod";
import { body, route } from "@/lib/server/http";
import { clearRefreshCookie, loadPortalUser, passwordSignIn, writeSessionCookies } from "@/lib/server/auth";
import { setPasswordWithSession, setPasswordWithToken } from "@/lib/server/passwords";
import { ApiError } from "@/lib/server/errors";

/** Redeem a one-time link: set the password, then sign the person in. */
export const POST = route(async (req) => {
  const input = await body(req, z.object({ token: z.string().min(10).max(500).optional(), accessToken: z.string().min(20).max(4000).optional(), password: z.string().max(200) }).strict().refine((v) => !!v.token !== !!v.accessToken));
  const { uid, email } = input.accessToken ? await setPasswordWithSession(input.accessToken, input.password) : await setPasswordWithToken(input.token!, input.password);
  if (!(await loadPortalUser(uid))) throw new ApiError(403, "no_portal_access", "Your password is set, but this sign-in has no portal access yet. Ask your agency contact to add you.");
  const s = await passwordSignIn(email, input.password);
  if (!s) throw new ApiError(503, "signin_failed", "Your password is set. Sign in with it now.");
  const res = NextResponse.json({ ok: true });
  clearRefreshCookie(res, req, true);
  writeSessionCookies(res, req, s, false);
  return res;
});
