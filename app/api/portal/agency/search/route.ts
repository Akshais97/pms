import { agencyRoute } from "@/lib/server/http";
import { search } from "@/lib/server/services/collab";
/** One search across the caller's clients. Creatives and briefs open in the agency's own screens. */
export const GET = agencyRoute(async (req, a) => {
  const term = req.nextUrl.searchParams.get("q") ?? "";
  const found = await Promise.all(a.accounts.map(async (ctx) => (await search(ctx, term)).results.map((r) => {
    const id = r.href.split("/").pop();
    const href = r.kind === "Creative" ? `/agency/production?client=${ctx.accountId}&creative=${id}` : r.kind === "Brief" ? `/agency/intake?client=${ctx.accountId}&brief=${id}` : r.href;
    return { ...r, href, sub: [ctx.accountName, r.sub].filter(Boolean).join(" · ") };
  })));
  return { results: found.flat().slice(0, 24) };
});
