import { NextResponse, type NextRequest } from "next/server";
import { optionalUser } from "@/lib/server/auth";
import { listAccountChoices } from "@/lib/server/access";
import { ALL_LEAVES } from "@/lib/shared/routes";
import { CONSENT_COOKIE, parseConsent } from "@/lib/shared/cookie-consent";

/**
 * Deep link into "your" workspace page from public pages, e.g. /go/approvals.
 * Signed in with one account (or a remembered last account): straight to that page.
 * Several accounts: the account chooser. Signed out: the landing page with the log-in dialog open.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const leaf = ALL_LEAVES.find((l) => l.key === section && !l.agencyOnly);
  const user = await optionalUser();
  const origin = req.nextUrl.origin;
  if (!user) return NextResponse.redirect(new URL(`/?login=1`, origin));
  const accounts = await listAccountChoices(user);
  const last = parseConsent(req.cookies.get(CONSENT_COOKIE)?.value).preferences ? req.cookies.get("pp_last")?.value : undefined;
  const pick = accounts.length === 1 ? accounts[0] : accounts.find((a) => a.id === last);
  if (!pick) return NextResponse.redirect(new URL("/select", origin));
  return NextResponse.redirect(new URL(`/w/${pick.id}${leaf?.path ?? "/overview"}`, origin));
}
