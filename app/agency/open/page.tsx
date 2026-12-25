"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { ALL_LEAVES } from "@/lib/shared/routes";
import { useAgency } from "@/components/agency/AgencyShell";
import { NoClients } from "@/components/agency/ui";
import { PageHead } from "@/components/ui";

/** Resolve a destination by registry key. Caller-supplied redirect URLs are never used. */
export default function ChooseClient() {
  const { clients } = useAgency();
  const to = useSearchParams().get("to");
  const leaf = ALL_LEAVES.find(item => item.key === to && !item.agencyOnly);
  const [query, setQuery] = useState("");
  const results = clients.filter(c => c.accountName.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <PageHead eyebrow={leaf?.label ?? "Agency"} title="Choose a client" />
      {!leaf ? <Link href="/agency/today">Return to Overview</Link> : !clients.length ? <NoClients /> : (
        <section className="ag-panel ag-choice" aria-label={leaf.label}>
          <label className="ag-search"><Search size={16} aria-hidden /><input type="search" placeholder="Find a client" aria-label="Find a client" value={query} onChange={e => setQuery(e.target.value)} /></label>
          {results.map(c => (
            <Link key={c.accountId} href={`/w/${c.accountId}${leaf.path}`} data-hand-link>
              <strong>{c.accountName}</strong><span>{leaf.label}</span><ChevronRight size={16} aria-hidden />
            </Link>
          ))}
          {!results.length && <p role="status">No matching clients. <button className="btn sm" onClick={() => setQuery("")}>Clear search</button></p>}
        </section>
      )}
    </>
  );
}
