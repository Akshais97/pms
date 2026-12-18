import { notFound } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { resolveAccount } from "@/lib/server/access";

export const dynamic = "force-dynamic";

/** The agency desk does not exist for client users: answer 404 on the server, as for any unknown route. */
export default async function AgencyOnly({ children, params }: { children: React.ReactNode; params: Promise<{ clientId: string }> }) {
  const { clientId } = await params;
  try {
    const ctx = await resolveAccount(await requireUser(), clientId);
    if (!ctx.isAgency) notFound();
  } catch {
    notFound();
  }
  return children;
}
