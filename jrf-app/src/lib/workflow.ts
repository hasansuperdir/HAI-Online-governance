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
  closed_covered: "Closed under existing LPO / contract",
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

export type Action = { key: string; label: string; needsReason: boolean; tone: "go" | "back" | "stop"; to?: string };

// Actions the holder of each step can take.
export const ACTIONS: Partial<Record<Status, Action[]>> = {
  draft: [
    { key: "submit", label: "Submit to department head", needsReason: false, tone: "go", to: "Department head" },
    { key: "withdraw", label: "Withdraw", needsReason: true, tone: "stop", to: "Closed as withdrawn. This cannot be undone." },
  ],
  returned_to_originator: [
    { key: "submit", label: "Resubmit to department head", needsReason: false, tone: "go", to: "Department head" },
    { key: "withdraw", label: "Withdraw", needsReason: true, tone: "stop", to: "Closed as withdrawn. This cannot be undone." },
  ],
  head_review: [
    { key: "accept", label: "Suitable: prepare JRF", needsReason: false, tone: "go", to: "You, to complete and sign the Job Request Form" },
    { key: "return", label: "Not suitable: return to originator", needsReason: true, tone: "back", to: "Originator, who can revise or withdraw" },
  ],
  head_preparing: [
    { key: "submit", label: "Sign and submit to EMO", needsReason: false, tone: "go", to: "EMO. Your signature and the form as saved are frozen in the history." },
    { key: "return", label: "Return to originator", needsReason: true, tone: "back", to: "Originator, who can revise or withdraw" },
  ],
  returned_to_head: [
    { key: "resubmit", label: "Revise, sign and resubmit to EMO", needsReason: false, tone: "go", to: "EMO. Your signature and the form as saved are frozen in the history." },
    { key: "reject", label: "Reject the request", needsReason: true, tone: "stop", to: "Closed as rejected. This cannot be undone." },
  ],
  legal_review: [
    { key: "confirm", label: "Legal obligation verified: send to EMO", needsReason: false, tone: "go", to: "EMO" },
    { key: "return", label: "Not verified: return to department head", needsReason: true, tone: "back", to: "Department head" },
  ],
  emo_review: [
    { key: "approve", label: "Approve", needsReason: false, tone: "go", to: "HAI for feasibility, or Finance first if unbudgeted" },
    { key: "return", label: "Return to department head", needsReason: true, tone: "back", to: "Department head" },
  ],
  finance_review: [
    { key: "approve", label: "Approve funding", needsReason: false, tone: "go", to: "HAI for feasibility" },
    { key: "return", label: "Reject: return to EMO", needsReason: true, tone: "back", to: "EMO, who returns it to the department head or cancels it" },
  ],
  hai_review: [
    { key: "accept", label: "Feasible: start project", needsReason: false, tone: "go", to: "HAI, project stages start" },
    { key: "covered", label: "Covered by LPO / contract: close", needsReason: true, tone: "stop", to: "Closed. Write the LPO or contract number in the reason." },
    { key: "not_feasible", label: "Not feasible: return to department head", needsReason: true, tone: "back", to: "Department head" },
  ],
  active: [
    { key: "ask_emo", label: "Ask EMO (stage gate or over budget)", needsReason: true, tone: "back", to: "EMO, who decides and returns it to HAI" },
    { key: "handover", label: "Hand over to department head", needsReason: false, tone: "go", to: "Department head, to check against the signed scope" },
  ],
  emo_decision: [{ key: "decide", label: "Record decision and return to HAI", needsReason: true, tone: "go", to: "HAI" }],
  handover_review: [
    { key: "accept", label: "Scope of work complied: accept", needsReason: false, tone: "go", to: "Completed. This closes the project." },
    { key: "return", label: "Not complied: return to HAI", needsReason: true, tone: "back", to: "HAI, delivery reopens" },
  ],
};

export const EMO_ACTIONS = (status: Status): Action[] =>
  CLOSED.includes(status) || status === "draft"
    ? []
    : status === "suspended"
      ? [
          { key: "resume", label: "Resume", needsReason: true, tone: "go", to: "Back to the step it was suspended at" },
          { key: "cancel", label: "Cancel", needsReason: true, tone: "stop", to: "Cancelled. This cannot be undone." },
        ]
      : [
          { key: "suspend", label: "Suspend", needsReason: true, tone: "back", to: "Suspended. Nothing moves until EMO resumes it." },
          { key: "cancel", label: "Cancel", needsReason: true, tone: "stop", to: "Cancelled. This cannot be undone." },
        ];

export const PRIORITY_LABEL = { normal: "Normal", urgent: "Urgent", legal: "Legal obligation", authority: "Authority obligation" } as const;

// Plain words for the history.
export const EVENT_LABEL: Record<string, string> = {
  submit: "Submitted", withdraw: "Withdrew", accept: "Accepted", return: "Returned", resubmit: "Resubmitted",
  confirm: "Verified", reject: "Rejected", approve: "Approved", not_feasible: "Not feasible", covered: "Closed: covered by LPO / contract",
  ask_emo: "Asked EMO", decide: "EMO decided", handover: "Handed over", suspend: "Suspended", resume: "Resumed", cancel: "Cancelled",
  edit: "Edited", correction: "Correction", baseline_approved: "Baseline approved",
};
