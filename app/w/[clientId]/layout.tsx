import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireUser } from "@/lib/server/auth";
import { canDecideCommercial, canDecideCreative, listAccountChoices, resolveAccount } from "@/lib/server/access";
import { ApiError } from "@/lib/server/errors";
import { Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";

/** Authenticated workspace. Account access is resolved on the server for every navigation. */
export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ clientId: string }> }) {
  const { clientId } = await params;
  let user;
  try {
    user = await requireUser();
  } catch (e) {
    const path = (await headers()).get("x-pathname") ?? `/w/${clientId}/overview`;
    if (!(e instanceof ApiError) || ![401, 403].includes(e.status)) throw e; // An outage is not a signed-out person.
    if (e.status === 403) redirect("/select");
    redirect(`/?expired=1&return=${encodeURIComponent(path)}`);
  }
  let ctx;
  try {
    ctx = await resolveAccount(user, clientId);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    notFound();
  }
  // Agency-only routes answer 404 to client users, decided here before anything streams.
  const pathname = (await headers()).get("x-pathname") ?? "";
  if (!ctx.isAgency && /^\/w\/[^/]+\/agency(\/|\?|$)/.test(pathname)) notFound();
  const accounts = await listAccountChoices(user);
  return (
    <Shell
      info={{
        accountId: ctx.accountId,
        accountName: ctx.accountName,
        campaignMonth: ctx.campaignMonth,
        timezone: ctx.timezone,
        role: ctx.role,
        isAgency: ctx.isAgency,
        isPM: ctx.isPM,
        canApprove: canDecideCreative(ctx),
        canCommercial: canDecideCommercial(ctx),
        canAdmin: !ctx.isAgency && ctx.capabilities.includes("client_admin"),
        user: { id: user.id, displayName: user.displayName },
        accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
      }}
    >
      {children}
    </Shell>
  );
}
