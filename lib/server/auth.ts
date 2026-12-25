import "server-only";
import { createClient, isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import { one } from "./db";
import { ApiError, unauthorized } from "./errors";

export const ACCESS_COOKIE = "pp_at";
export const REFRESH_COOKIE = "pp_rt";
export const SESSION_REFRESH_COOKIE = "pp_session_rt";
const REMEMBER_SECONDS = 14 * 24 * 60 * 60;

export type SessionUser = {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  side: "client" | "agency";
};

let admin: SupabaseClient | null = null;
/** Server-only Supabase client. The service key never reaches the browser. */
export function supabaseAdmin(): SupabaseClient {
  if (admin) return admin;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new ApiError(503, "auth_unconfigured", "Sign-in isn't configured on this server yet. Contact your agency.");
  admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

/** A fresh, stateless client for password sign-in and refresh (no shared session state). */
function authClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/**
 * The sign-in service gets a second try. If it still doesn't answer, that is said as it is: a short outage must not
 * read as a wrong password, and must not end the session of someone who is working.
 */
async function answered<T extends { error: unknown }>(ask: () => Promise<T>, again = true): Promise<T> {
  const away = (e: unknown) => isAuthRetryableFetchError(e) || Number((e as { status?: number } | null)?.status ?? 0) >= 500;
  const unavailable = () => new ApiError(503, "auth_unavailable", "Sign-in isn't answering right now. Nothing is lost. Try again in a moment.");
  // Nobody waits longer than this, whatever the library is still trying.
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, no) => { timer = setTimeout(() => no(unavailable()), Number(process.env.PORTAL_AUTH_WAIT_MS ?? 8000)); });
  const inTime = () => Promise.race([ask(), limit]);
  try {
    let r = await inTime();
    if (again && away(r.error)) { await new Promise((next) => setTimeout(next, 300)); r = await inTime(); }
    if (away(r.error)) throw unavailable();
    return check(r);
  } finally { clearTimeout(timer); }
}
function check<T extends { error: unknown }>(r: T): T {
  if ((r.error as { status?: number } | null)?.status === 429) throw new ApiError(429, "rate_limited", "Too many attempts. Wait a minute and try again.");
  return r;
}

// Short cache of verified tokens. Membership and active status are re-read from the DB on every request.
const verified = new Map<string, { uid: string; until: number }>();
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

async function verifyAccessToken(token: string): Promise<string | null> {
  const k = hashToken(token);
  const hit = verified.get(k);
  if (hit && hit.until > Date.now()) return hit.uid;
  const { data, error } = await answered(() => supabaseAdmin().auth.getUser(token));
  if (error || !data.user) return null;
  // Respect token expiry even when cached.
  const exp = decodeExp(token);
  verified.set(k, { uid: data.user.id, until: Math.min(Date.now() + 30_000, exp ? exp * 1000 : Date.now() + 30_000) });
  if (verified.size > 5000) verified.clear();
  return data.user.id;
}

function decodeExp(token: string): number | null {
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    return typeof p.exp === "number" ? p.exp : null;
  } catch {
    return null;
  }
}

export async function loadPortalUser(uid: string): Promise<SessionUser | null> {
  const row = await one<{ id: string; tenant_id: string; email: string; display_name: string; side: "client" | "agency" }>(
    "select id, tenant_id, email, display_name, side from portal.users where id = $1 and active",
    [uid],
  );
  return row ? { id: row.id, tenantId: row.tenant_id, email: row.email, displayName: row.display_name, side: row.side } : null;
}

/** Resolve the signed-in portal user from the request cookies, or throw 401. */
export async function requireUser(): Promise<SessionUser> {
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value;
  if (!token) throw unauthorized();
  const uid = await verifyAccessToken(token);
  if (!uid) throw unauthorized();
  const user = await loadPortalUser(uid);
  if (!user) throw new ApiError(403, "no_portal_access", "This sign-in has no portal access. Ask your agency contact to add you.");
  return user;
}

/** Nobody signed in gives null. A server that can't answer is an error, not a signed-out person. */
export async function optionalUser(): Promise<SessionUser | null> {
  try {
    return await requireUser();
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return null;
    throw e;
  }
}

export async function passwordSignIn(email: string, password: string) {
  const { data, error } = await answered(() => authClient().auth.signInWithPassword({ email, password }));
  if (error || !data.session) return null;
  return { access: data.session.access_token, refresh: data.session.refresh_token, expiresIn: data.session.expires_in, uid: data.user.id };
}

export async function refreshSession(refreshToken: string) {
  const { data, error } = await answered(() => authClient().auth.refreshSession({ refresh_token: refreshToken }), false); // The library already retries this one.
  if (error || !data.session) return null;
  return { access: data.session.access_token, refresh: data.session.refresh_token, expiresIn: data.session.expires_in };
}

export async function revokeSession(accessToken: string) {
  verified.delete(hashToken(accessToken));
  await supabaseAdmin().auth.admin.signOut(accessToken, "local").catch(() => {});
}

/** Secure only when the request actually arrived over HTTPS (directly or via a proxy); browsers drop Secure cookies on plain http. */
function cookieOptions(maxAge: number | undefined, req: NextRequest) {
  const https = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https" || req.nextUrl?.protocol === "https:";
  return { httpOnly: true, sameSite: "lax" as const, secure: https, path: "/", ...(maxAge === undefined ? {} : { maxAge }) };
}

type AuthCookies = Pick<Awaited<ReturnType<typeof cookies>>, "get">;
export function readRefreshCookie(jar: AuthCookies) {
  const sessionToken = jar.get(SESSION_REFRESH_COOKIE)?.value;
  if (sessionToken) return { token: sessionToken, remember: false };
  const persistentToken = jar.get(REFRESH_COOKIE)?.value;
  return persistentToken ? { token: persistentToken, remember: true } : null;
}

export function clearRefreshCookie(res: NextResponse, req: NextRequest, remember: boolean) {
  res.cookies.set(remember ? REFRESH_COOKIE : SESSION_REFRESH_COOKIE, "", cookieOptions(0, req));
}

export function writeSessionCookies(
  res: NextResponse,
  req: NextRequest,
  session: { access: string; refresh: string; expiresIn: number },
  remember: boolean,
) {
  res.cookies.set(ACCESS_COOKIE, session.access, cookieOptions(remember ? session.expiresIn : undefined, req));
  res.cookies.set(remember ? REFRESH_COOKIE : SESSION_REFRESH_COOKIE, session.refresh,
    cookieOptions(remember ? REMEMBER_SECONDS : undefined, req));
}
