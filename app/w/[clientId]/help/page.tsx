"use client";
import Link from "next/link";
import { useAccount } from "@/components/Shell";
import { PageHead } from "@/components/ui";
import { HELP, helpFor } from "@/lib/shared/help";

export default function HelpPage() {
  const acct = useAccount();
  const entries = Object.keys(HELP).map((k) => helpFor(k, acct.isAgency)).filter(Boolean) as { title: string; path: string; steps: string[] }[];
  return (
    <>
      <PageHead eyebrow="Help & Support" title="How the portal works" />
      <div className="grid cols-2">
        {entries.map((h) => (
          <section key={h.path} className="card">
            <div className="spread"><h2 style={{ margin: 0 }}>{h.title}</h2><Link className="btn sm" href={`/w/${acct.accountId}${h.path}`}>Open</Link></div>
            <ul>{h.steps.map((s) => <li key={s} className="small">{s}</li>)}</ul>
          </section>
        ))}
        <section className="card">
          <h2>Keyboard</h2>
          <ul className="small">
            <li>Tab through the top menu. ← → move between sections, ↓ opens a menu, Esc closes it.</li>
            <li>Ctrl + / (⌘ + / on Mac) opens or closes the assistant.</li>
            <li>In Approval Studio, “Add comment at position” places a pin without a mouse.</li>
          </ul>
        </section>
        <section className="card">
          <h2>Still stuck?</h2>
          <p className="small">Ask in your project&apos;s conversation and your agency team will reply there.</p>
          <Link className="btn sm" href={`/w/${acct.accountId}/projects`}>Open projects</Link>
        </section>
      </div>
    </>
  );
}
