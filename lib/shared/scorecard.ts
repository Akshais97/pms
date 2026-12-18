import type { CollaborationReport } from "@/lib/server/services/collaboration";

export function scorecard(m: CollaborationReport) {
  return [
    { label: "On-time inputs", rate: m.onTimeInputs },
    { label: "Approval turnaround", rate: m.approvalTurnaround },
    { label: "Feedback within SLA", rate: m.feedbackWithinSla },
    { label: "Agency delivery adherence", rate: m.agencyDelivery },
  ];
}

export function deliverySummary(m: CollaborationReport) {
  return [
    { label: "Completed deliverables", value: m.completedDeliverables, detail: "Approved during this period" },
    { label: "Client dependencies overdue", value: m.clientOverdue, detail: "Client tasks still open at the cutoff" },
    { label: "Agency tasks overdue", value: m.agencyOverdue, detail: "Agency tasks still open at the cutoff" },
  ];
}

export const percent = (rate: CollaborationReport["progress"]) =>
  rate ? Math.round(rate.value * 1000) / 10 + "%" : "No eligible items";

export function delay(m: CollaborationReport, side: string) {
  if (!m.delayWorkingHoursBySide) return "No calendar";
  const value = m.delayWorkingHoursBySide[side];
  return value == null ? "None recorded" : value + " h";
}
