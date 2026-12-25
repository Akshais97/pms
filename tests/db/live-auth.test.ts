// Opt-in live check of invitations, recovery and roles against the real Supabase Auth project:
//   PORTAL_LIVE_AUTH=1 npx vitest run --config vitest.db.config.mts tests/db/live-auth.test.ts
// Isolated portal database; one synthetic auth user (example.com) that is deleted at the end.
// Supabase's own reset email is switched off (PORTAL_SUPABASE_AUTH_MAIL=off); links are issued and redeemed directly.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/server/errors";
import { one, q } from "@/lib/server/db";
import { loadPortalUser, passwordSignIn, supabaseAdmin } from "@/lib/server/auth";
import { resolveAccount } from "@/lib/server/access";
import { inviteMember, revokeMember } from "@/lib/server/services/admin";
import { issuePasswordLink, setPasswordWithSession, setPasswordWithToken } from "@/lib/server/passwords";
import { closePool, dropWorld, makeWorld, rid } from "./fixture";

const live = process.env.PORTAL_LIVE_AUTH === "1";
const email = `portal-test+invitee-${randomUUID().slice(0, 8)}@example.com`;
let w: Awaited<ReturnType<typeof makeWorld>>;
let uid: string | undefined;
beforeAll(async () => { if (live) { process.env.PORTAL_SUPABASE_AUTH_MAIL = "off"; w = await makeWorld(); } });
afterAll(async () => {
  if (live) {
    if (uid) await supabaseAdmin().auth.admin.deleteUser(uid);
    if (uid) { await q("delete from portal.activity where actor_id=$1", [uid]).catch(() => {}); }
    await dropWorld(w);
  }
  await closePool();
});
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { if (e instanceof ApiError) return e.status; throw e; } };

describe.skipIf(!live)("live auth: invitation, recovery, roles", () => {
  it("only a PM (or client admin) can invite; the invite creates a real sign-in and portal access once", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const input = { email, name: "Ira (invited approver)", role: "client_approver" as const, capabilities: ["approve_creative" as const], origin: "https://portal.example.test" };
    expect(await status(inviteMember(client, { ...input, requestId: rid() }))).toBe(403);
    const requestId = rid();
    await inviteMember(pm, { ...input, requestId });
    await inviteMember(pm, { ...input, requestId }); // retry: same receipt, no second membership
    const u = await one<{ id: string; side: string }>("select id, side from portal.users where email=$1", [email]);
    uid = u!.id;
    expect(u!.side).toBe("client");
    const auth = await supabaseAdmin().auth.admin.getUserById(uid);
    expect(auth.data.user?.email).toBe(email);
    expect((await q("select 1 from portal.memberships where user_id=$1", [uid])).length).toBe(1);
    const notice = await q<{ subject: string }>("select subject from portal.outbox where user_id=$1", [uid]);
    expect(notice.length).toBe(1);
    // No password yet: nobody can sign in as them.
    expect(await passwordSignIn(email, "not-the-password-123")).toBeNull();
  }, 60_000);

  it("a one-time link sets the password once; a reused link is refused", async () => {
    const link = await issuePasswordLink(email, "https://portal.example.test");
    expect(link).toMatch(/^https:\/\/portal\.example\.test\/set-password\?token=/);
    const token = decodeURIComponent(new URL(link!).searchParams.get("token")!);
    expect(await status(setPasswordWithToken(token, "short"))).toBe(422);
    const pw = `Pw-${randomUUID()}`;
    expect(await setPasswordWithToken(token, pw)).toMatchObject({ uid, email });
    expect(await status(setPasswordWithToken(token, `${pw}-again`))).toBe(410);
    const s = await passwordSignIn(email, pw);
    expect(s?.uid).toBe(uid);
    // An ordinary signed-in session can't be used to change the password without the emailed link.
    expect(await status(setPasswordWithSession(s!.access, `Pw-${randomUUID()}`))).toBe(410);
  }, 60_000);

  it("the emailed recovery link (Supabase redirect with a recovery session) sets a new password", async () => {
    const { data } = await supabaseAdmin().auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: "https://portal.example.test/set-password" } });
    const res = await fetch(data.properties!.action_link, { redirect: "manual" });
    const location = res.headers.get("location") ?? "";
    const hash = new URLSearchParams(location.split("#")[1] ?? "");
    expect(hash.get("type")).toBe("recovery");
    const pw = `Pw-${randomUUID()}`;
    expect(await setPasswordWithSession(hash.get("access_token")!, pw)).toMatchObject({ uid, email });
    expect((await passwordSignIn(email, pw))?.uid).toBe(uid);
  }, 60_000);

  it("the invited role decides what they can do; revoking ends access on the next request", async () => {
    const user = (await loadPortalUser(uid!))!;
    const ctx = await resolveAccount(user, w.A);
    expect(ctx).toMatchObject({ isAgency: false, role: "client_approver" });
    expect(ctx.capabilities).toContain("approve_creative");
    expect(ctx.capabilities).not.toContain("approve_commercial");
    expect(await status(resolveAccount(user, w.B))).toBe(404); // not even told the account exists
    const pm = await w.ctx("pm", w.A);
    await revokeMember(pm, uid!, { requestId: rid() });
    expect([403, 404]).toContain(await status(resolveAccount(user, w.A)));
  }, 60_000);
});
