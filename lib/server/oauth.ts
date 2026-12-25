import "server-only";
import { createHash, randomBytes } from "node:crypto";

/**
 * Google sign-in through Supabase Auth with PKCE. The verifier and a state value live in a short-lived
 * httpOnly cookie; the code exchange happens on the server. Only existing portal users get a session:
 * a Google account without a portal user is signed out again.
 */

export const OAUTH_COOKIE = "pp_oauth";
const b64url = (b: Buffer) => b.toString("base64url");
export const newVerifier = () => b64url(randomBytes(32));
export const challengeFor = (verifier: string) => b64url(createHash("sha256").update(verifier).digest());
export const newState = () => b64url(randomBytes(16));

/** Only same-site paths. */
export const safeNext = (next: string | null | undefined) => (next && /^\/(?!\/)[\w\-./?=&%#]*$/.test(next) && !next.startsWith("/api/") ? next : "/");

let cached: { at: number; google: boolean } | null = null;
/** True only when Supabase reports the Google provider enabled and the portal hasn't switched it off. */
export async function googleEnabled(fetcher: typeof fetch = fetch): Promise<boolean> {
  if (process.env.PORTAL_GOOGLE_SIGNIN === "false") return false;
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return false;
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.google;
  try {
    const r = await fetcher(`${url}/auth/v1/settings`, { headers: { apikey: key }, signal: AbortSignal.timeout(4000) });
    const s = (await r.json()) as { external?: { google?: boolean } };
    cached = { at: Date.now(), google: r.ok && s.external?.google === true };
  } catch {
    cached = { at: Date.now(), google: false };
  }
  return cached.google;
}
export const resetGoogleCache = () => { cached = null; };

export function authorizeUrl(origin: string, state: string, challenge: string) {
  const redirect = `${origin}/api/auth/callback?s=${encodeURIComponent(state)}`;
  const u = new URL(`${process.env.SUPABASE_URL}/auth/v1/authorize`);
  u.searchParams.set("provider", "google");
  u.searchParams.set("redirect_to", redirect);
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "s256");
  return u.toString();
}

export async function exchangeCode(code: string, verifier: string, fetcher: typeof fetch = fetch) {
  const r = await fetcher(`${process.env.SUPABASE_URL}/auth/v1/token?grant_type=pkce`, {
    method: "POST",
    headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, "content-type": "application/json" },
    body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) return null;
  const s = (await r.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; user?: { id?: string } };
  if (!s.access_token || !s.refresh_token || !s.user?.id) return null;
  return { access: s.access_token, refresh: s.refresh_token, expiresIn: s.expires_in ?? 3600, uid: s.user.id };
}
