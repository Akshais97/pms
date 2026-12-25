"use client";
import { useAccount } from "@/components/Shell";
import { WorkspaceCalendar } from "@/components/WorkspaceCalendar";

export default function CalendarPage() {
  const account = useAccount();
  return <WorkspaceCalendar accountId={account.accountId} timezone={account.timezone} me={account.user.id} clients={[{ id: account.accountId, name: account.accountName, timezone: account.timezone }]} />;
}
