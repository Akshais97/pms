// A sign-in service that doesn't answer must not read as a wrong password or an ended session.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

let answers: { status: number; body: object }[] = [], asked = 0, server: http.Server;
const status = (p: Promise<unknown>) => p.then((v) => v, (e: { status?: number }) => e.status);
const session = { access_token: "a", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: { id: "u1", aud: "authenticated" } };
beforeAll(async () => {
  server = http.createServer((_, res) => { asked++; const a = answers.length > 1 ? answers.shift()! : answers[0]; res.writeHead(a.status, { "content-type": "application/json" }); res.end(JSON.stringify(a.body)); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  vi.stubEnv("SUPABASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic"); vi.stubEnv("PORTAL_AUTH_WAIT_MS", "1200");
});
afterAll(() => { server.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
beforeEach(() => { asked = 0; });

test("a wrong password is a wrong password", async () => {
  const { passwordSignIn } = await import("@/lib/server/auth");
  answers = [{ status: 400, body: { code: "invalid_credentials", message: "Invalid login credentials" } }];
  expect(await passwordSignIn("a@example.com", "x")).toBeNull();
  expect(asked).toBe(1);
});
test("a hiccup is tried again, and nobody notices", async () => {
  const { passwordSignIn } = await import("@/lib/server/auth");
  answers = [{ status: 503, body: {} }, { status: 200, body: session }];
  expect(await passwordSignIn("a@example.com", "x")).toMatchObject({ access: "a", refresh: "r" });
});
test("an outage is called an outage, for signing in and for staying signed in", async () => {
  const { passwordSignIn, refreshSession } = await import("@/lib/server/auth");
  answers = [{ status: 503, body: {} }];
  expect(await status(passwordSignIn("a@example.com", "x"))).toBe(503);
  expect(await status(refreshSession("r"))).toBe(503);
  answers = [{ status: 400, body: { code: "refresh_token_not_found", message: "gone" } }];
  expect(await refreshSession("r")).toBeNull();
});
test("the browser keeps its page during an outage and only leaves on a clear no", async () => {
  const { tryRefresh } = await import("@/lib/client/api"), next = () => new Promise((r) => setTimeout(r, 5));
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 503 })); expect(await status(tryRefresh())).toBe(503); await next();
  vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); }); expect(await status(tryRefresh())).toBe(0); await next();
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 })); expect(await tryRefresh()).toBe(false); await next();
  vi.stubGlobal("fetch", async () => new Response("{}")); expect(await tryRefresh()).toBe(true);
});
