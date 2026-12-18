import { NextResponse } from "next/server";
import { z } from "zod";
import { body, route } from "@/lib/server/http";
import { sendResetLink } from "@/lib/server/passwords";
import { ApiError } from "@/lib/server/errors";

const recent = new Map<string, number>();

/** Always answers the same way, whether or not the email has an account. */
export const POST = route(async (req) => {
  const { email } = await body(req, z.object({ email: z.string().email().max(200) }).strict());
  const key = email.toLowerCase();
  const last = recent.get(key) ?? 0;
  if (Date.now() - last < 60_000) throw new ApiError(429, "rate_limited", "A link was just sent. Wait a minute before asking again.");
  recent.set(key, Date.now());
  const origin = process.env.PORTAL_ORIGIN ?? req.nextUrl.origin;
  await sendResetLink(email, origin).catch(() => {});
  return NextResponse.json({ ok: true, message: "If that email has portal access, a link to set a new password is on its way." });
});
