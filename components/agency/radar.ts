// One client's risk signals, put in the agency's words and pointed at the agency's own screens.
// `today` is the client's date as components/gantt/schedule.ts#long writes it. The rules and evidence stay in components/risk/risk.ts, so both sides always see the same facts.
import type { Signal } from "@/components/risk/risk";

export function forAgency(found: Signal, client: string, manager: boolean, today: string): Signal {
  // A weekend date has no working day left, but it isn't due today.
  const s = found.timing === "Due today" && !found.evidence.some((e) => e.endsWith(today)) ? { ...found, timing: "No working days left" } : found;
  const id = s.id.slice(s.id.indexOf(":") + 1);
  const creative = s.href?.match(/\/approvals\/([^/?]+)/)?.[1];
  const period = s.href?.match(/[?&]period=(\d{4}-\d{2})/)?.[1];
  const card = creative ? `/agency/production?client=${client}&creative=${creative}` : s.href;
  const chase = s.owner === "client";
  switch (s.kind) {
    case "input": return { ...s, href: `/agency/schedule?client=${client}&view=delays&delay=${id}`, action: chase ? "Chase it, or agree a new date." : "Deliver it, or ask for a new date." };
    case "deadline": return { ...s, href: `/agency/schedule?client=${client}&task=${id}`, action: chase ? "Chase it, or ask for a new date." : "Finish it, or ask for a new date." };
    case "approval": return { ...s, href: card, action: "Remind the client from the creative." };
    case "target": return { ...s, href: card };
    case "scope": return { ...s, ...(manager && { href: `/agency/commercial?client=${client}${period ? `&period=${period}` : ""}` }), action: chase ? "The price is with the client. Follow it up." : s.action };
    default: return s;
  }
}
