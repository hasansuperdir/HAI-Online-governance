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
