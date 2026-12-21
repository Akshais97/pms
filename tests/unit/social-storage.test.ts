import { afterEach, expect, test, vi } from "vitest";
import type { AccessCtx } from "@/lib/server/access";
import { one, q } from "@/lib/server/db";
import { analyseSocialReport, listSocialReports, socialSource } from "@/lib/server/services/social-reports";

vi.mock("@/lib/server/db", () => ({ one: vi.fn(), q: vi.fn() }));
vi.mock("node:fs/promises", async importOriginal => ({
  ...await importOriginal<typeof import("node:fs/promises")>(),
  readFile: async () => Buffer.from("fixture"),
}));
vi.mock("@/lib/server/services/social-pdf", () => ({
  extractSocialPdf: async () => ({ layout: ["channels"], channels: [], creative: [] }),
}));

const ctx = { accountId: "target", tenantId: "tenant" } as AccessCtx;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

test("before migration only the configured workspace can view the private report", async () => {
  vi.stubEnv("PORTAL_SOCIAL_SAMPLE_ACCOUNT_ID", ctx.accountId);
  vi.mocked(one).mockResolvedValue({ ready: false });
  const other = { ...ctx, accountId: "other" };
  expect(await listSocialReports(ctx)).toMatchObject({ canUpload: false, demo: { id: "sample" } });
  expect(await (await socialSource(ctx, "sample")).text()).toBe("fixture");
  expect(await listSocialReports(other)).toEqual({ canUpload: false, demo: null, items: [] });
  await expect(socialSource(other, "sample")).rejects.toThrow();
  await expect(analyseSocialReport(ctx, { fileId: "file", requestId: "request-id" })).rejects.toThrow();
  expect(q).not.toHaveBeenCalled();
});

test("after migration the workspace library and upload control are enabled", async () => {
  vi.stubEnv("PORTAL_SOCIAL_SAMPLE_ACCOUNT_ID", undefined);
  vi.mocked(one).mockResolvedValue({ ready: true });
  vi.mocked(q).mockResolvedValue([{ id: "saved" }]);
  expect(await listSocialReports(ctx)).toEqual({ canUpload: true, items: [{ id: "saved" }], demo: null });
  expect(q).toHaveBeenCalledWith(expect.stringContaining("portal.social_reports"), [ctx.tenantId, ctx.accountId]);
});
