import type { Status } from "@/lib/workflow";

// RIBA Plan of Work stage names, with what each stage means in HAI's process. Stage 8 is HAI's extension.
export const STAGES: { n: number; name: string; hai: string }[] = [
  { n: 0, name: "Strategic definition", hai: "Request raised, department preparation, Legal verification if needed" },
  { n: 1, name: "Preparation and briefing", hai: "Issued to EMO, awaiting the approval decision" },
  { n: 2, name: "Concept design", hai: "Approved by EMO. Finance approval too if unbudgeted, then HAI feasibility" },
  { n: 3, name: "Spatial coordination", hai: "HAI design development" },
  { n: 4, name: "Technical design", hai: "HAI technical design, procurement" },
  { n: 5, name: "Manufacturing and construction", hai: "Delivery on site" },
  { n: 6, name: "Handover", hai: "HAI hands over; the department head accepts against the signed scope" },
  { n: 7, name: "Use", hai: "Owner operation and use; defects and follow-up" },
  { n: 8, name: "End of life", hai: "Disposal or retirement (HAI extension to RIBA)" },
];

export const stageName = (n: number | null | undefined) => (n == null ? "" : `Stage ${n} · ${STAGES[n]?.name ?? ""}`);

// A short phrase beside the stage number, for the header and the section summary.
export function stageNote(stage: number | null, status: Status, financeReturned = false, stage8: string | null = null): string {
  if (stage == null) return "";
  if (status === "emo_review" && financeReturned) return "Returned to EMO by Finance";
  if (status === "finance_review") return "Awaiting Finance approval";
  if (status === "suspended") return "Suspended by EMO";
  if (status === "cancelled") return "Cancelled";
  if (status === "completed" && stage === 6) return "Completed, accepted by owner";
  if (status === "completed" && stage === 8) return stage8 === "completed" ? "Disposal completed" : "Disposal initiated";
  if (status === "completed") return "In use by owner";
  if (status === "closed_covered") return "Closed under existing LPO / contract";
  if (status === "handover_review") return "Owner checking against signed scope";
  if (stage === 6 && (status === "active" || status === "emo_decision")) return "Returned by owner, HAI closing out";
  if (status === "emo_review") return "With EMO";
  if (stage >= 3 && stage <= 5) return "In progress";
  return "";
}
