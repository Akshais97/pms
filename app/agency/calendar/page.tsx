"use client";
import { WorkspaceCalendar } from "@/components/WorkspaceCalendar";
import { useAgency } from "@/components/agency/AgencyShell";
import { ClientFilter, Seg, useClient, useParams } from "@/components/agency/ui";

export default function AgencyCalendar() {
  const { client } = useClient();
  const { clients, user } = useAgency();
  const [sp, set] = useParams();
  const agenda = sp.get("view") === "agenda";
  return (
    <WorkspaceCalendar agency agenda={agenda} accountId={client?.accountId} timezone={client?.timezone} me={user.id}
      clients={(client ? [client] : clients).map(c => ({ id: c.accountId, name: c.accountName, timezone: c.timezone }))}
      controls={<>
        <Seg label="Calendar view" value={agenda ? "agenda" : "month"}
          onChange={v => set({ view: v === "agenda" ? v : null, day: null }, true)}
          options={[{ id: "month", label: "Month" }, { id: "agenda", label: "Agenda" }]} />
        <ClientFilter all />
      </>} />
  );
}
