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
};
