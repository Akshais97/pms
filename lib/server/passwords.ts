import "server-only";
import { createClient } from "@supabase/supabase-js";
import { one } from "./db";
import { supabaseAdmin } from "./auth";
import { ApiError } from "./errors";

/**
 * One-time "set your password" links. The link carries Supabase's hashed recovery token to our own
 * /set-password page, so no redirect allowlist is needed and the person chooses their own password.
 * Links expire with the project's OTP expiry (Supabase default: 1 hour).
 */
export async function issuePasswordLink(email: string, origin: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin().auth.admin.generateLink({ type: "recovery", email });
  if (error || !data.properties?.hashed_token) return null;
  return `${origin}/set-password?token=${encodeURIComponent(data.properties.hashed_token)}`;
}

export const PASSWORD_RULE = "Use at least 10 characters.";
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return PASSWORD_RULE;
  if (pw.length > 200) return "Use 200 characters or fewer.";
  return null;
}

/** Redeems a one-time token and sets the new password. Returns the user id. */
export async function setPasswordWithToken(token: string, password: string): Promise<{ uid: string; email: string }> {
  const problem = passwordProblem(password);
  if (problem) throw new ApiError(422, "invalid", "Some fields need attention.", { password: problem });
  const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.verifyOtp({ token_hash: token, type: "recovery" });
  if (error || !data.user?.email) throw new ApiError(410, "link_expired", "This link has expired or was already used. Ask for a new one from the sign-in page.");
  const upd = await supabaseAdmin().auth.admin.updateUserById(data.user.id, { password });
  if (upd.error) throw new ApiError(422, "invalid", "Some fields need attention.", { password: "Choose a different password." });
  return { uid: data.user.id, email: data.user.email };
}

/**
 * Sets a password from a Supabase recovery or invite session: the access token Supabase puts in the
 * /set-password URL after the person opens the emailed link (the same reset the ERP uses).
 * Only sessions that came from an email link are accepted, never an ordinary signed-in session.
 */
export async function setPasswordWithSession(accessToken: string, password: string): Promise<{ uid: string; email: string }> {
  const problem = passwordProblem(password);
  if (problem) throw new ApiError(422, "invalid", "Some fields need attention.", { password: problem });
  const expired = () => new ApiError(410, "link_expired", "This link has expired or was already used. Ask for a new one below.");
  const { data, error } = await supabaseAdmin().auth.getUser(accessToken);
  if (error || !data.user?.email) throw expired();
  let methods: string[] = [];
  try {
    const claims = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8")) as { amr?: { method: string }[]; sub?: string };
    if (claims.sub !== data.user.id) throw expired();
    methods = (claims.amr ?? []).map((m) => m.method);
  } catch {
    throw expired();
  }
  if (!methods.some((m) => ["recovery", "invite", "otp", "magiclink"].includes(m))) throw expired();
  const upd = await supabaseAdmin().auth.admin.updateUserById(data.user.id, { password });
  if (upd.error) throw new ApiError(422, "invalid", "Some fields need attention.", { password: "Choose a different password." });
  return { uid: data.user.id, email: data.user.email };
}

/**
 * Forgot-password, as in the ERP: Supabase Auth sends its own reset email, which brings the person
 * back to /set-password. Only portal users are sent one; the response never reveals whether an account exists.
 */
export async function sendResetLink(email: string, origin: string) {
  const u = await one<{ id: string }>(`select id from portal.users where lower(email)=lower($1) and active and not is_synthetic`, [email]);
  if (!u) return;
  // Local and live tests turn off Supabase's own email; the link itself is still issued and tested.
  if (process.env.PORTAL_SUPABASE_AUTH_MAIL === "off") return;
  const { error } = await supabaseAdmin().auth.resetPasswordForEmail(email, { redirectTo: `${origin}/set-password` });
  if (error) console.error("[auth] reset email not sent:", error.status ?? "", error.code ?? "");
}
