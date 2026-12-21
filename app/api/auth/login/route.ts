import { NextResponse } from "next/server";
import { z } from "zod";
import { body, route } from "@/lib/server/http";
import { clearRefreshCookie, loadPortalUser, passwordSignIn, writeSessionCookies } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/errors";

const attempts = new Map<string, number[]>();
function limited(key: string) {
  const t = Date.now();
  const list = (attempts.get(key) ?? []).filter((x) => t - x < 60_000);
  list.push(t);
  attempts.set(key, list);
  return list.length > 8;
}

export const POST = route(async (req) => {
  const { email, password, remember } = await body(req, z.object({
    email: z.string().email().max(200),
    password: z.string().min(1).max(200),
    remember: z.boolean().default(false),
  }).strict());
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (limited(`${ip}:${email.toLowerCase()}`)) throw new ApiError(429, "rate_limited", "Too many attempts. Wait a minute and try again.");
  const s = await passwordSignIn(email, password);
  // Neutral message: don't reveal whether the account exists.
  if (!s) throw new ApiError(401, "bad_credentials", "That email and password don't match. Check them and try again.");
  const user = await loadPortalUser(s.uid);
  if (!user) throw new ApiError(403, "no_portal_access", "This sign-in has no portal access. Ask your agency contact to add you.");
  const res = NextResponse.json({ user: { id: user.id, displayName: user.displayName, side: user.side } });
  clearRefreshCookie(res, req, !remember);
  writeSessionCookies(res, req, s, remember);
  return res;
});
