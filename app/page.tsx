import { redirect } from "next/navigation";
import { optionalUser } from "@/lib/server/auth";
import { safeReturnPath } from "@/lib/shared/routes";
import { Landing } from "@/components/Landing";

export default async function Home({ searchParams }: { searchParams: Promise<{ return?: string; expired?: string; login?: string }> }) {
  const sp = await searchParams;
  const user = await optionalUser();
  const back = safeReturnPath(sp.return);
  if (user) redirect(back ?? "/select");
  return <Landing returnTo={back} expired={sp.expired === "1"} openLogin={sp.login === "1" || !!back} />;
}
