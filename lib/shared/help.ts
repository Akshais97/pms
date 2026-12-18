import { ALL_LEAVES } from "./routes";

type HelpEntry = { title: string; path: string; client: string[]; agency: string[] };

/** Maintained feature map for contextual help and the assistant's get_help tool. */
export const HELP: Record<string, HelpEntry> = {
  overview: { title: "Overview", path: "/overview", client: ["“Needs your attention” lists what is waiting on you, overdue first.", "Each row names the owner, what happens if it waits, and the next step.", "Switch accounts from the account menu at the top right."], agency: ["Shows the same queue the client sees for this account, plus agency-side work."] },
  approvals: { title: "Approval Studio", path: "/approvals", client: ["Pending review lists versions assigned to you. History keeps every decided version.", "Click the image to drop a numbered pin, or use “Add comment at position” with the keyboard.", "Request changes sends one consolidated note and counts one revision round. Comments alone don't count.", "Approve confirms the exact version you're looking at, and you get a receipt."], agency: ["Prepare versions and record QA on the Agency desk. Only QA-cleared versions can be published to the client's approver."] },
  briefs: { title: "Briefs & Requests", path: "/briefs", client: ["Your draft saves privately until you share it.", "Share partial sends what you have now. The receipt names what is still missing.", "Submit complete needs all five core inputs. “No offer”, “No relevant dates” and “No paid spend” are valid answers."], agency: ["Received briefs appear on the Agency desk. Accept inputs or request clarification with a due time."] },
  projects: { title: "My Projects & Tasks", path: "/projects", client: ["Open a project to see shared tasks, deliverables, activity and the project chat."], agency: ["Agency staff also see private tasks, marked Private."] },
  timeline: { title: "Timeline & Blockers", path: "/timeline", client: ["Original dates never change. Forecast is calculated from dependencies and the working calendar. Agreed dates appear only after you accept a proposal.", "When the agency proposes a new date, agree or decline it under Date changes.", "Raise a blocker when something is stuck. Everyone on the account is emailed. Mark it resolved when it clears.", "What-if lets you delay an input and see what moves. It never changes real dates."], agency: ["Propose a revised date under Date changes. It only becomes the agreed date when a client approver accepts it."] },
  scope: { title: "Scope of Work", path: "/scope", client: ["Compare contracted, delivered and remaining units per month.", "Request extra work. Your agency prices it. Only people with commercial approval can accept a quote."], agency: ["Quote requested changes and record deliveries of approved deliverables."] },
  calendar: { title: "Calendar", path: "/calendar", client: ["All shared deadlines, review due dates and brief due dates. Click a day for details."], agency: [] },
  campaigns: { title: "Campaign Calendar", path: "/campaigns", client: ["Shows when each creative goes live and on which channel, coloured by review status.", "Click a post to open it in Approval Studio."], agency: ["Set or change a go-live date and channel with Schedule. Clients see the date once the creative is shared."] },
  meetings: { title: "Meetings & Decisions", path: "/meetings", client: ["Schedule a meeting and invite people from either side. Invites go out by email.", "Record decisions and follow-ups during or after the meeting. A follow-up with an owner appears in their Pending Actions."], agency: ["The organiser and the PM can edit notes, mark a meeting held or cancel it."] },
  reminders: { title: "Reminders", path: "/inbox?tab=reminders", client: ["Private reminders for yourself. When one is due you get a notification and an email. Snooze or mark it done."], agency: [] },
  "pending-actions": { title: "Pending Actions", path: "/inbox?tab=actions", client: ["Everything waiting on you across briefs, approvals, dates, quotes, meetings and blockers.", "Use the arrow buttons to put them in your own order. It's saved for you only."], agency: [] },
  files: { title: "Files & Brand Hub", path: "/files", client: ["Upload references and guidelines. Files are checked before they can be attached."], agency: [] },
  reports: { title: "Reports & Collaboration", path: "/reports", client: ["Choose a project and period for the collaboration scorecard, delivery summary and PDF. Published reports come from your agency.", "Every figure is calculated from the same records you see elsewhere. “No eligible items” means there's nothing to measure yet, not zero.", "Download the report as a PDF or export CSV for the same figures, project and period."], agency: [] },
  inbox: { title: "Inbox", path: "/inbox?tab=chats", client: ["Pending actions are things you need to do. Reading a notification doesn't complete an action.", "All chats includes pin threads. Each opens at the exact version."], agency: [] },
  agency: { title: "Agency desk", path: "/agency", client: [], agency: ["Review received briefs, prepare versions, record QA and publish to the named approver."] },
};

export function helpFor(key: string, isAgency: boolean) {
  const h = HELP[key];
  if (!h) return null;
  const steps = isAgency ? [...h.agency, ...h.client] : h.client;
  if (!steps.length) return null;
  return { title: h.title, path: h.path, steps };
}

// Keep the help map in step with the route registry.
for (const k of Object.keys(HELP)) if (!ALL_LEAVES.some((l) => l.key === k)) throw new Error(`help key without route: ${k}`);
