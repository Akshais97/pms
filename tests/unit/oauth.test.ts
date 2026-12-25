import { afterEach, expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { authorizeUrl, challengeFor, exchangeCode, googleEnabled, resetGoogleCache, safeNext } from "@/lib/server/oauth";

afterEach(() => { resetGoogleCache(); vi.unstubAllEnvs(); });
const env = () => { vi.stubEnv("SUPABASE_URL", "https://sb.example.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key"); };
const json = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

test("PKCE challenge is the S256 of the verifier (RFC 7636 appendix B)", () => {
  expect(challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("Google shows only when Supabase reports it enabled and the portal hasn't turned it off", async () => {
  env();
  expect(await googleEnabled(json({ external: { google: false, email: true } }))).toBe(false);
  resetGoogleCache();
  expect(await googleEnabled(json({ external: { google: true } }))).toBe(true);
  resetGoogleCache();
  expect(await googleEnabled((async () => { throw new Error("down"); }) as unknown as typeof fetch)).toBe(false);
  resetGoogleCache();
  vi.stubEnv("PORTAL_GOOGLE_SIGNIN", "false");
  expect(await googleEnabled(json({ external: { google: true } }))).toBe(false);
});

test("authorize URL carries provider, PKCE and a state-bearing redirect", () => {
  env();
  const u = new URL(authorizeUrl("https://portal.example.test", "st4te", "ch4l"));
  expect(u.origin + u.pathname).toBe("https://sb.example.test/auth/v1/authorize");
  expect(Object.fromEntries(u.searchParams)).toEqual({ provider: "google", redirect_to: "https://portal.example.test/api/auth/callback?s=st4te", code_challenge: "ch4l", code_challenge_method: "s256" });
});

test("code exchange returns a session only for a complete response", async () => {
  env();
  expect(await exchangeCode("c", "v", json({ access_token: "a", refresh_token: "r", expires_in: 60, user: { id: "u1" } }))).toEqual({ access: "a", refresh: "r", expiresIn: 60, uid: "u1" });
  expect(await exchangeCode("c", "v", json({ error: "bad" }, false))).toBeNull();
  expect(await exchangeCode("c", "v", json({ access_token: "a" }))).toBeNull();
});

test("only same-site return paths are kept", () => {
  expect(safeNext("/w/abc/overview?tab=x")).toBe("/w/abc/overview?tab=x");
  for (const bad of ["//evil.example", "https://evil.example", "/api/auth/logout", "javascript:alert(1)", null]) expect(safeNext(bad)).toBe("/");
});
