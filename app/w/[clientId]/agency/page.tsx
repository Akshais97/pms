import { redirect } from "next/navigation";

const AREAS = ["today", "clients", "intake", "production", "schedule", "commercial", "team", "reporting", "admin"];

/** The old per-client desk moved to the agency workspace. Links in earlier emails still land in the right place. */
export default async function OldDesk({ params, searchParams }: { params: Promise<{ clientId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { clientId } = await params;
  const sp = await searchParams;
  const p = new URLSearchParams({ client: clientId });
  if (typeof sp.brief === "string") { p.set("brief", sp.brief); redirect(`/agency/intake?${p}`); }
  if (typeof sp.deliverable === "string") { p.set("creative", sp.deliverable); redirect(`/agency/production?${p}`); }
  redirect(`/agency/${AREAS.includes(String(sp.area)) ? sp.area : "today"}?${p}`);
}
