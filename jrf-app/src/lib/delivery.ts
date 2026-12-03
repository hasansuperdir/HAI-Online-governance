// HAI Project Delivery: shared labels. The module reads the shared JRF but keeps its own records.
export const DELIVERY_ROLE: Record<string, string> = {
  project_lead: "Project lead",
  discipline_lead: "Discipline lead",
  team_member: "Team member",
  doc_controller: "Document controller",
};
export const DELIVERY_ROLES = Object.keys(DELIVERY_ROLE);

export const LOG_LABEL: Record<string, string> = {
  workspace_opened: "Workspace opened on HAI acceptance",
  member_added: "Member added",
  member_removed: "Member removed",
  lead_changed: "Project lead changed",
  document_registered: "Document registered",
  revision_submitted: "Revision submitted for review",
  review_recorded: "Review recorded",
  document_issued: "Document formally issued",
  milestone_added: "Milestone added",
  milestone_updated: "Milestone forecast or actual updated",
  update_prepared: "Progress update prepared",
  update_published: "Progress update published to the shared JRF",
  item_raised: "Register entry raised",
  item_updated: "Register entry updated",
  item_closed: "Register entry closed",
  gate_item_added: "Stage review item added",
  gate_item_met: "Stage review evidence recorded",
  handover_submitted: "Handover package submitted",
  handover_accepted: "Handover package accepted",
  handover_returned: "Handover package returned",
  contract_created: "Contract profile created (draft)",
  contract_verified: "Contract profile verified against executed documents",
  contract_active: "Contract profile activated",
  contract_rule_decided: "Contract period decided (signed reference)",
  contract_party_updated: "Appointment receipt or revocation recorded",
  contract_deadline_closed: "Contract clock closed",
};

// Document Control. Review outcome, issue purpose and visibility are separate fields.
export const OUTCOME: Record<string, string> = {
  accepted: "Accepted",
  accepted_comments: "Accepted with comments",
  revise_resubmit: "Revise and resubmit",
};
export const REVIEW_STATE: Record<string, string> = { no_revision: "No revision yet", in_review: "In review", ...OUTCOME };
export const PURPOSE: Record<string, string> = {
  information: "For information",
  comment: "For comment",
  approval: "For approval",
  tender: "For tender",
  construction: "For construction",
  handover: "For handover",
  record: "As record",
};
export const PURPOSE_NEEDS_ACCEPTANCE = ["approval", "tender", "construction", "handover", "record"];
export const VISIBILITY: Record<string, string> = {
  project_team: "Project team only",
  shared_jrf: "Shared JRF (published)",
};

type IssueLike = { id: string; document_id: string; revision_id: string; issued_at: string };
type RevLike = { id: string; rev: string; submitted_at: string };
// An issue is superseded once a later revision of the same document has been issued.
export function supersededBy(issues: IssueLike[], revs: Map<string, RevLike>): Map<string, string> {
  const out = new Map<string, string>();
  const byDoc = new Map<string, IssueLike[]>();
  issues.forEach((i) => byDoc.set(i.document_id, [...(byDoc.get(i.document_id) ?? []), i]));
  byDoc.forEach((list) => {
    const latest = [...list].sort((a, b) => (revs.get(b.revision_id)?.submitted_at ?? "").localeCompare(revs.get(a.revision_id)?.submitted_at ?? ""))[0];
    const latestRev = revs.get(latest.revision_id);
    list.forEach((i) => { if (i.revision_id !== latest.revision_id && latestRev) out.set(i.id, latestRev.rev); });
  });
  return out;
}


export const ITEM_KIND: Record<string, string> = { action: "Action", risk: "Risk", issue: "Issue", change: "Change" };

// The same formulas as project_metrics() in the database, applied to an unpublished update for the preview.
export type UpdateFigures = { status_date: string; pv: number; ev: number; ac: number; etc_bottom_up: number | null; forecast_finish: string | null };
export type BaselineFigures = { version: number; bac: number; baseline_start: string; baseline_finish: string } | null;
export function previewMetrics(u: UpdateFigures, b: BaselineFigures, requested: number | null) {
  const pv = Number(u.pv), ev = Number(u.ev), ac = Number(u.ac);
  const etcIn = u.etc_bottom_up == null ? null : Number(u.etc_bottom_up);
  const spi = pv > 0 ? ev / pv : null;
  const cpi = ac > 0 ? ev / ac : null;
  const bac = b ? Number(b.bac) : null;
  const eac = !b ? null : etcIn != null ? ac + etcIn : cpi && cpi > 0 ? bac! / cpi : null;
  const method = !b ? null : etcIn != null ? "AC + HAI forecast ETC" : cpi && cpi > 0 ? "BAC / CPI" : null;
  const delta = b && u.forecast_finish
    ? Math.round((new Date(u.forecast_finish + "T00:00:00Z").getTime() - new Date(b.baseline_finish + "T00:00:00Z").getTime()) / 86400000) : null;
  return {
    can_see: true, requested, baseline_version: b?.version ?? null, bac, baseline_start: b?.baseline_start ?? null, baseline_finish: b?.baseline_finish ?? null,
    pending_version: null, status_date: u.status_date, pv, ev, ac, spi, cpi, sv: ev - pv, cv: ev - ac,
    eac, eac_method: method, etc: eac != null ? eac - ac : null, vac: eac != null && bac != null ? bac - eac : null,
    forecast_finish: u.forecast_finish, actual_finish: null, finish_delta_days: delta, stale: false, report_version: b?.version ?? null,
  };
}

export const GATE_STAGES = [3, 4, 5, 6];

// Contracts. Dates stay candidates until the profile is active and the rule has a signed decision.
export const CONTRACT_STATUS: Record<string, string> = { draft: "Draft, not active", verified: "Verified, not active", active: "Active" };
export const PARTY_ROLE: Record<string, string> = {
  employer: "Employer", engineer: "Engineer", engineer_assistant: "Engineer's assistant", employer_representative: "Employer's representative",
  contractor: "Contractor", contractor_representative: "Contractor's representative", design_consultant: "Design consultant", supervision_consultant: "Supervision consultant",
};
export const RESPONSIBLE: Record<string, string> = {
  contractor: "Contractor", engineer: "Engineer", employer: "Employer", design_consultant: "Design consultant",
  supervision_consultant: "Supervision consultant", hai: "HAI", finance: "Finance",
};
export const CLOCK_TYPE: Record<string, string> = { contractual: "Contractual", consultant: "Consultant", internal_sla: "Internal SLA", statutory: "Statutory" };
export const UNIT: Record<string, string> = { hours: "hours", calendar_days: "calendar days", working_days: "working days" };
export const SCOPE: Record<string, string> = { works: "Works", section: "Section", part: "Part" };
export const CLOSE_OUTCOME: Record<string, string> = { done: "Done", not_applicable: "Not applicable", superseded: "Superseded" };
export const eventLabel = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ").replace(/\btoc\b/gi, "TOC").replace(/\bipc\b/gi, "IPC").replace(/\bdnp\b/gi, "DNP");
