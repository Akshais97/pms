/**
 * The single route registry: navigation, help, the assistant and links all read from here.
 * Order is fixed by the PRD: Overview, Approvals (second), Projects, Calendar, Resources, Insights.
 */
export type NavLeaf = { key: string; label: string; path: string; description: string; agencyOnly?: boolean };
export type NavGroup = { key: string; label: string; path: string; items: NavLeaf[] };

export const NAV: NavGroup[] = [
  { key: "overview", label: "Overview", path: "/overview", items: [{ key: "overview", label: "Overview", path: "/overview", description: "What needs you, next seven days and project health" }] },
  {
    key: "approvals", label: "Approvals", path: "/approvals", items: [
      { key: "approvals", label: "Approval Studio", path: "/approvals", description: "Review versions, pin feedback and approve" },
      { key: "quality", label: "Quality Check", path: "/agency#quality", description: "Check artwork against the approved specification and sign it off", agencyOnly: true },
      { key: "briefs", label: "Briefs & Requests", path: "/briefs", description: "Monthly briefs, one-off requests and receipts" },
    ],
  },
  {
    key: "projects", label: "Projects", path: "/projects", items: [
      { key: "projects", label: "My Projects & Tasks", path: "/projects", description: "Shared projects, tasks, activity and chat" },
      { key: "timeline", label: "Timeline & Blockers", path: "/timeline", description: "Original, forecast, agreed and actual dates" },
      { key: "gantt", label: "Gantt Chart", path: "/gantt", description: "Campaign workflow and what-if project schedules" },
      { key: "risk", label: "Risk Radar", path: "/risk", description: "Deadlines, dependencies, pending approvals and scope risks" },
      { key: "scope", label: "Scope of Work Check", path: "/scope", description: "Contracted, delivered and extra units" },
    ],
  },
  {
    key: "calendar", label: "Calendar", path: "/calendar", items: [
      { key: "calendar", label: "Overall Calendar", path: "/calendar", description: "All shared deadlines, reviews and briefs" },
      { key: "campaigns", label: "Campaign Calendar", path: "/campaigns", description: "When each creative goes live, and where" },
    ],
  },
  {
    key: "resources", label: "Resources", path: "/files", items: [
      { key: "files", label: "Files & Brand Hub", path: "/files", description: "Uploads, references and approved assets" },
      { key: "meetings", label: "Meetings & Decisions", path: "/meetings", description: "Agendas, decisions and follow-ups" },
    ],
  },
  { key: "insights", label: "Insights", path: "/reports", items: [{ key: "reports", label: "Reports & Collaboration", path: "/reports", description: "Collaboration scorecard, delivery summary and monthly reports" }, { key: "social-report", label: "Social Media Report", path: "/social-report", description: "Upload a PDF and explore insights from its metrics" }] },
];

/** The Inbox utility menu. Pending actions is listed first: it is the queue that needs you. */
export const INBOX_NAV: NavLeaf[] = [
  { key: "pending-actions", label: "Pending Actions", path: "/inbox?tab=actions", description: "Everything waiting on you, in your order" },
  { key: "inbox", label: "All chats", path: "/inbox?tab=chats", description: "Project, task and pin conversations" },
  { key: "notifications", label: "Notifications", path: "/inbox?tab=notifications", description: "Updates on your work" },
  { key: "mentions", label: "Mentions", path: "/inbox?tab=mentions", description: "Where someone tagged you" },
  { key: "reminders", label: "Reminders", path: "/inbox?tab=reminders", description: "Your private reminders" },
];

export const AGENCY_NAV: NavLeaf = { key: "agency", label: "Agency desk", path: "/agency", description: "Brief intake, QA sign-off and publishing", agencyOnly: true };

export const ALL_LEAVES: NavLeaf[] = [...NAV.flatMap((g) => g.items), ...INBOX_NAV, { key: "help", label: "Help & Support", path: "/help", description: "How the portal works" }, { key: "team", label: "People on this account", path: "/team", description: "Who can see and approve work" }, AGENCY_NAV];

export const wPath = (accountId: string, path: string) => `/w/${accountId}${path}`;

/** Return-URL allowlist: only local portal paths. */
export function safeReturnPath(p: string | null | undefined): string | null {
  if (!p || typeof p !== "string") return null;
  if (!p.startsWith("/") || p.startsWith("//") || p.includes("\\")) return null;
  if (!/^\/(w\/[0-9a-f-]{36}(\/[A-Za-z0-9_\-/]*)?(\?[A-Za-z0-9_\-=&%.]*)?|select)$/.test(p)) return null;
  return p;
}
