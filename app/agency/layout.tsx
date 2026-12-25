import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { optionalUser } from "@/lib/server/auth";
import { agencyCtx, isManager } from "@/lib/server/agency";
import { AgencyShell } from "@/components/agency/AgencyShell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { default: "Agency", template: "%s · Agency" } };

/** The agency's workspace across its clients. Client users are sent to their own account. */
export default async function AgencyLayout({ children }: { children: React.ReactNode }) {
  const user = await optionalUser();
  if (!user) redirect(`/?expired=1&return=${encodeURIComponent((await headers()).get("x-pathname") ?? "/agency/today")}`);
  if (user.side !== "agency") redirect("/select");
  const a = await agencyCtx(user);
  const accounts = a.accounts.map((x) => ({ id: x.accountId, name: x.accountName }));
  const me = { id: user.id, displayName: user.displayName };
  return (
    <AgencyShell
      info={{
        user: me, isAdmin: a.isAdmin, isManager: isManager(a),
        clients: a.accounts.map((x) => ({ accountId: x.accountId, accountName: x.accountName, campaignMonth: x.campaignMonth, timezone: x.timezone, role: x.role, isAgency: true, isPM: x.isPM, canApprove: false, canCommercial: false, canAdmin: false, user: me, accounts })),
      }}
    >
      {children}
    </AgencyShell>
  );
}
