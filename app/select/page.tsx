import { PortalBoot } from "@/components/startup/PortalBoot";
import Link from "next/link";
import { redirect } from "next/navigation";
import { optionalUser } from "@/lib/server/auth";
import { cookies } from "next/headers";
import { listAccountChoices } from "@/lib/server/access";
import { CONSENT_COOKIE, parseConsent } from "@/lib/shared/cookie-consent";

export const metadata = { title: "Choose an account" };

/** Explicit account choice. With one account we continue; with several we never silently pick the first. */
export default async function Select() {
  const user = await optionalUser();
  if (!user) redirect("/?expired=1");
  // The agency works across clients, so it starts on its own list instead of choosing one.
  if (user.side === "agency") redirect("/agency/today");
  const accounts = await listAccountChoices(user);
  if (accounts.length === 1) redirect(`/w/${accounts[0].id}/overview`);
  // Remembered on this device (preference cookie): offered first, never chosen silently.
  const jar = await cookies();
  const last = parseConsent(jar.get(CONSENT_COOKIE)?.value).preferences ? jar.get("pp_last")?.value : undefined;
  accounts.sort((a, b) => Number(b.id === last) - Number(a.id === last));
  return (
    <main className="main" style={{ paddingTop: 64, maxWidth: 640 }}>
      {user.side === "client" && <PortalBoot kind="client" />}
      <div className="eyebrow">Signed in as {user.displayName}</div>
      <h1 className="title">Choose an account</h1>
      {accounts.length === 0 ? (
        <div className="alert" style={{ marginTop: 20 }}>
          <div>
            <p style={{ marginTop: 0 }}>You don&apos;t have access to any client accounts yet. Ask your agency contact to add you.</p>
            <form action="/api/auth/logout" method="post"><button className="btn sm">Sign out</button></form>
          </div>
        </div>
      ) : (
        <ul className="list card" style={{ marginTop: 20 }}>
          {accounts.map((a) => (
            <li key={a.id} className="spread">
              <div>
                <strong>{a.name}</strong>
                <div className="small muted">{a.role.replace(/_/g, " ")}</div>
              </div>
              <Link className="btn primary sm" href={`/w/${a.id}/overview`} aria-label={`Open ${a.name}`}>{a.id === last ? "Continue" : "Open"}</Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
