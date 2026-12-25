import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { optionalUser, readRefreshCookie } from "@/lib/server/auth";
import { safeReturnPath } from "@/lib/shared/routes";
import { PortalBoot } from "@/components/startup/PortalBoot";
import { Landing } from "@/components/Landing";

export default async function Home({ searchParams }: { searchParams: Promise<{ return?: string; expired?: string; login?: string }> }) {
  const sp = await searchParams;
  const user = await optionalUser().catch(() => null); // The front page opens even when the server behind it is struggling.
  const back = safeReturnPath(sp.return);
  if (user) redirect(back ?? "/select");
  const restoreSession = sp.expired === "1" || readRefreshCookie(await cookies()) !== null;
  return <>{!sp.login && !restoreSession && !back && <PortalBoot kind="landing" />}<Landing returnTo={back} expired={restoreSession} openLogin={!!sp.login || !!back} result={sp.login && sp.login !== "1" ? sp.login : null} /></>;
}
