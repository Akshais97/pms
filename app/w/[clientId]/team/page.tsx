"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { api, errMsg, newRequestId, ApiClientError } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { ErrorState, Loading, PageHead, Success } from "@/components/ui";

type Member = { id: string; name: string; side: string; role: string; canApproveCreative: boolean; email?: string };
const ROLE: Record<string, string> = { client_contributor: "Contributor", client_approver: "Approver", agency_member: "Agency team", agency_pm: "Agency PM" };

export default function TeamPage() {
  const acct = useAccount();
  const qc = useQueryClient();
  const key = ["members", acct.accountId];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ items: Member[] }>(`/api/portal/clients/${acct.accountId}/members`) });
  const canInvite = acct.isPM || acct.canAdmin;
  const [form, setForm] = useState({ name: "", email: "", role: acct.isAgency ? "client_approver" : "client_approver", approveCreative: true, approveCommercial: false, admin: false });
  const [rid, setRid] = useState(newRequestId);
  const [done, setDone] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/members`, { method: "POST", json: { requestId: rid, name: form.name, email: form.email, role: form.role, capabilities: form.role.startsWith("client") ? [...(form.approveCreative ? ["approve_creative"] : []), ...(form.approveCommercial ? ["approve_commercial"] : []), ...(form.admin ? ["client_admin"] : [])] : [] } }),
    onSuccess: () => { setDone(`${form.name} was added and emailed a link to set their password.`); setRid(newRequestId()); setForm({ ...form, name: "", email: "" }); qc.invalidateQueries({ queryKey: key }); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/portal/clients/${acct.accountId}/members/${id}`, { method: "DELETE", headers: { "x-request-id": newRequestId() } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  const fe = invite.error instanceof ApiClientError ? invite.error.fieldErrors ?? {} : {};
  const [confirm, setConfirm] = useState<string | null>(null);
  return (
    <>
      <PageHead eyebrow="Account" title={`People on ${acct.accountName}`} />
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <div className="grid cols-2" style={{ gap: 20, alignItems: "start" }}>
          {(["client", "agency"] as const).map((side) => (
            <section key={side} className="card">
              <h2>{side === "client" ? acct.isAgency ? acct.accountName : "Your team" : "Agency team"}</h2>
              <ul className="list">
                {q.data.items.filter((m) => m.side === side).map((m) => (
                  <li key={m.id} className="spread">
                    <div><strong>{m.name}</strong>{m.id === acct.user.id && <span className="small muted"> (you)</span>}<div className="small muted">{ROLE[m.role] ?? m.role}{m.canApproveCreative && m.side === "client" ? " · can approve work" : ""}{m.email ? ` · ${m.email}` : ""}</div></div>
                    {acct.isPM && m.id !== acct.user.id && (confirm === m.id ? (
                      <span className="row"><button className="btn sm danger" onClick={() => remove.mutate(m.id)} disabled={remove.isPending}>Remove access</button><button className="btn ghost sm" onClick={() => setConfirm(null)}>Keep</button></span>
                    ) : <button className="btn ghost sm" onClick={() => setConfirm(m.id)}>Remove…</button>)}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {remove.isError && <div className="err" role="alert">{errMsg(remove.error)}</div>}
      {canInvite && (
        <form className="card grid cols-2" style={{ gap: 12, marginTop: 20 }} onSubmit={(e) => { e.preventDefault(); setDone(null); invite.mutate(); }}>
          <h2 style={{ gridColumn: "1/-1", margin: 0 }}><UserPlus size={18} aria-hidden /> Add someone</h2>
          <label className="field"><span className="label">Name</span><input className="input" required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />{fe.name && <span className="err">{fe.name}</span>}</label>
          <label className="field"><span className="label">Work email</span><input className="input" type="email" required maxLength={200} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />{fe.email && <span className="err">{fe.email}</span>}</label>
          <label className="field"><span className="label">Role</span>
            <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="client_approver">Client approver</option><option value="client_contributor">Client contributor</option>
              {acct.isPM && <><option value="agency_member">Agency team member</option><option value="agency_pm">Agency PM</option></>}
            </select></label>
          {form.role.startsWith("client") && (
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="label">Can</legend>
              <label className="row small"><input type="checkbox" checked={form.approveCreative} onChange={(e) => setForm({ ...form, approveCreative: e.target.checked })} /> Approve creative work</label>
              <label className="row small"><input type="checkbox" checked={form.approveCommercial} onChange={(e) => setForm({ ...form, approveCommercial: e.target.checked })} /> Approve quotes for extra work</label>
              <label className="row small"><input type="checkbox" checked={form.admin} onChange={(e) => setForm({ ...form, admin: e.target.checked })} /> Add other people</label>
            </fieldset>
          )}
          <div className="row" style={{ gridColumn: "1/-1" }}><button className="btn primary" disabled={invite.isPending}>{invite.isPending ? "Adding…" : "Add and email an invite"}</button><span className="small muted">They choose their own password from the email.</span></div>
          {invite.isError && !Object.keys(fe).length && <div className="err" role="alert" style={{ gridColumn: "1/-1" }}>{errMsg(invite.error)}</div>}
          {done && <div style={{ gridColumn: "1/-1" }}><Success>{done}</Success></div>}
        </form>
      )}
    </>
  );
}
