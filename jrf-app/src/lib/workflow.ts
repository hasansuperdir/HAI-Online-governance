// UI view of the workflow. The database function jrf_transition() is the
// authority: it checks the actor, the step and the required fields.

export type Status =
  | "draft" | "head_review" | "returned_to_originator" | "head_preparing" | "legal_review"
  | "emo_review" | "finance_review" | "returned_to_head" | "hai_review"
  | "active" | "emo_decision" | "handover_review" | "completed" | "rejected"
  | "withdrawn" | "not_feasible" | "closed_covered" | "suspended" | "cancelled";

export type Holder = "originator" | "head" | "emo" | "finance" | "legal" | "hai" | null;

export const STATUS_LABEL: Record<Status, string> = {
  draft: "Draft",
  head_review: "Department head evaluating",
  returned_to_originator: "Returned to originator",
  head_preparing: "Department head preparing JRF",
  legal_review: "Legal verifying the legal obligation",
  emo_review: "EMO review",
  finance_review: "Finance review (unbudgeted)",
  returned_to_head: "Returned to department head",
  hai_review: "HAI feasibility review",
  active: "Project in progress",
  emo_decision: "Waiting for EMO decision",
  handover_review: "Handover: scope check by department head",
  completed: "Completed",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  not_feasible: "Not feasible (closed, old rule)",
  closed_covered: "Closed: covered by LPO / contract",
  suspended: "Suspended by EMO",
  cancelled: "Cancelled by EMO",
};

export const HOLDER_LABEL: Record<Exclude<Holder, null>, string> = {
  originator: "Originator",
  head: "Department / BU Head",
  emo: "EMO",
  finance: "Finance",
  legal: "Legal",
  hai: "HAI",
};

export const CLOSED: Status[] = ["completed", "rejected", "withdrawn", "not_feasible", "closed_covered", "cancelled"];

export type Action = { key: string; label: string; needsReason: boolean; tone: "go" | "back" | "stop" };

// Actions the holder of each step can take.
export const ACTIONS: Partial<Record<Status, Action[]>> = {
  draft: [
    { key: "submit", label: "Submit to department head", needsReason: false, tone: "go" },
    { key: "withdraw", label: "Withdraw", needsReason: false, tone: "stop" },
  ],
  returned_to_originator: [
    { key: "submit", label: "Resubmit to department head", needsReason: false, tone: "go" },
    { key: "withdraw", label: "Withdraw", needsReason: false, tone: "stop" },
  ],
  head_review: [
    { key: "accept", label: "Suitable: prepare JRF", needsReason: false, tone: "go" },
    { key: "return", label: "Not suitable: return to originator", needsReason: true, tone: "back" },
  ],
  head_preparing: [
    { key: "submit", label: "Sign and submit to EMO", needsReason: false, tone: "go" },
    { key: "return", label: "Return to originator", needsReason: true, tone: "back" },
  ],
  returned_to_head: [
    { key: "resubmit", label: "Revise, sign and resubmit to EMO", needsReason: false, tone: "go" },
    { key: "reject", label: "Reject to originator", needsReason: true, tone: "stop" },
  ],
  legal_review: [
    { key: "confirm", label: "Legal obligation verified: send to EMO", needsReason: false, tone: "go" },
    { key: "return", label: "Not verified: return to department head", needsReason: true, tone: "back" },
  ],
  emo_review: [
    { key: "approve", label: "Approve", needsReason: false, tone: "go" },
    { key: "return", label: "Return to department head", needsReason: true, tone: "back" },
  ],
  finance_review: [
    { key: "approve", label: "Approve funding", needsReason: false, tone: "go" },
    { key: "return", label: "Return to department head", needsReason: true, tone: "back" },
  ],
  hai_review: [
    { key: "accept", label: "Feasible: start project", needsReason: false, tone: "go" },
    { key: "covered", label: "Covered by LPO / contract: close", needsReason: true, tone: "stop" },
    { key: "not_feasible", label: "Not feasible: return to department head", needsReason: true, tone: "back" },
  ],
  active: [
    { key: "ask_emo", label: "Ask EMO (stage gate or over budget)", needsReason: true, tone: "back" },
    { key: "handover", label: "Hand over to department head", needsReason: false, tone: "go" },
  ],
  emo_decision: [{ key: "decide", label: "Record decision and return to HAI", needsReason: true, tone: "go" }],
  handover_review: [
    { key: "accept", label: "Scope of work complied: accept", needsReason: false, tone: "go" },
    { key: "return", label: "Not complied: return to HAI", needsReason: true, tone: "back" },
  ],
};

export const EMO_ACTIONS = (status: Status): Action[] =>
  CLOSED.includes(status)
    ? []
    : status === "suspended"
      ? [
          { key: "resume", label: "Resume", needsReason: true, tone: "go" },
          { key: "cancel", label: "Cancel", needsReason: true, tone: "stop" },
        ]
      : [
          { key: "suspend", label: "Suspend", needsReason: true, tone: "back" },
          { key: "cancel", label: "Cancel", needsReason: true, tone: "stop" },
        ];

export const PRIORITY_LABEL = { normal: "Normal", urgent: "Urgent", legal: "Legal obligation", authority: "Authority obligation" } as const;
