import type { Status } from "@/lib/workflow";

type Step = { key: string; label: string; who: string; stage: string };
export type TrackEvent = { action: string; from_status: string | null; to_status: string | null };

// Where each open status sits on the request's path.
const STEP_OF: Partial<Record<Status, string>> = {
  draft: "request", returned_to_originator: "request",
  head_review: "head", head_preparing: "jrf", returned_to_head: "jrf",
  legal_review: "legal", emo_review: "emo", finance_review: "finance",
  hai_review: "hai", active: "project", emo_decision: "project",
  handover_review: "handover",
};

// How a request that closed early ended. "ok" closes with a tick (nothing wrong), "stop" with a cross.
const ENDING: Partial<Record<Status, { note: string; tone: "ok" | "stop" }>> = {
  closed_covered: { note: "Closed under existing LPO / contract", tone: "ok" },
  withdrawn: { note: "Withdrawn by originator", tone: "stop" },
  rejected: { note: "Rejected", tone: "stop" },
  cancelled: { note: "Cancelled by EMO", tone: "stop" },
  not_feasible: { note: "Not feasible (closed, old rule)", tone: "stop" },
};

// The step where an early-closed request ended: the step it was at when the closing action happened.
function endStep(status: Status, events: TrackEvent[]): string | undefined {
  if (status === "not_feasible" || status === "closed_covered") return "hai";
  const close = [...events].reverse().find((e) => e.to_status === status);
  let from = close?.from_status as Status | undefined;
  if (from === "suspended") {
    const susp = [...events].reverse().find((e) => e.to_status === "suspended");
    from = (susp?.from_status ?? undefined) as Status | undefined;
  }
  return from ? STEP_OF[from] : undefined;
}

export default function StatusPanel(props: {
  jrfNo: string; status: Status; statusLabel: string; waitingFor: string; respondBy: string; overdue: boolean;
  priorityLegal: boolean; unbudgeted: boolean; beforeSuspend: Status | null; closed: boolean; hasAction: boolean;
  events: TrackEvent[]; stage7: boolean; stage8: string | null;
}) {
  const steps: Step[] = [
    { key: "request", label: "Request raised", who: "Originator", stage: "Stage 0" },
    { key: "head", label: "Department head evaluates", who: "Department head", stage: "Stage 0" },
    { key: "jrf", label: "JRF prepared and signed", who: "Department head", stage: "Stage 0" },
    ...(props.priorityLegal ? [{ key: "legal", label: "Legal verification", who: "Legal", stage: "Stage 0" }] : []),
    { key: "emo", label: "EMO review and approval", who: "EMO", stage: "Stage 1 → 2" },
    ...(props.unbudgeted ? [{ key: "finance", label: "Finance approval", who: "Finance", stage: "Stage 2" }] : []),
    { key: "hai", label: "HAI feasibility", who: "HAI", stage: "Stage 2" },
    { key: "project", label: "Project delivery", who: "HAI", stage: "Stages 3–5" },
    { key: "handover", label: "Handover acceptance and JRF completion", who: "Department head", stage: "Stage 6" },
    { key: "operation", label: "Owner operation and use", who: "Owner", stage: "Stage 7" },
    { key: "eol", label: "End of life or disposal", who: "Owner", stage: "Stage 8 · HAI extension" },
  ];
  const idx = (k?: string) => (k ? steps.findIndex((s) => s.key === k) : -1);
  const ending = ENDING[props.status];
  const endIdx = ending ? idx(endStep(props.status, props.events)) : -1;
  const effective = props.status === "suspended" ? props.beforeSuspend : props.status;

  // Completed: delivery is done; Stage 7 and 8 follow the owner's records.
  const completedIdx = props.status === "completed"
    ? props.stage8 === "completed" ? steps.length : props.stage8 ? idx("eol") : idx("operation")
    : -1;
  const cur = ending ? endIdx : props.status === "completed" ? completedIdx : idx(effective ? STEP_OF[effective] : undefined);
  const returned = props.status === "returned_to_originator" || props.status === "returned_to_head";

  return (
    <aside className="status-panel card" aria-label="Request status">
      <p className="muted" style={{ margin: 0 }}>{props.jrfNo}</p>
      <p className={`sp-status ${props.closed ? "sp-closed" : returned || props.status === "suspended" ? "sp-back" : ""}`}>{props.statusLabel}</p>
      {!props.closed && <>
        <p className="sp-line"><span className="muted">Waiting for</span><br />{props.waitingFor}</p>
        {props.respondBy && <p className="sp-line"><span className="muted">Respond by</span><br /><span className={props.overdue ? "overdue" : ""}>{props.respondBy}</span></p>}
        {props.hasAction && <a className="btn sp-go" href="#action">Go to your action ↓</a>}
      </>}
      <ol className="steps">
        {steps.map((s, i) => {
          let state: "done" | "now" | "todo" | "na" | "end";
          if (ending) state = endIdx < 0 ? "na" : i < endIdx ? "done" : i === endIdx ? (ending.tone === "ok" ? "done" : "end") : "na";
          else state = cur >= 0 && i < cur ? "done" : i === cur ? "now" : "todo";
          const note = ending && i === endIdx ? ending.note
            : s.key === "eol" && props.stage8 === "entered" ? "Disposal initiated"
            : s.key === "operation" && state === "now" ? (props.stage7 ? "In use by owner" : "Record owner operation") : "";
          return (
            <li key={s.key} className={`step-${state}`}>
              <span className="dot" aria-hidden>{state === "done" ? "✓" : state === "end" ? "✕" : ""}</span>
              <span className="step-text">
                <span>{s.label}{s.who && <span className="muted"> · {s.who}</span>}
                  {state === "now" && !note && <strong className="sp-here"> ← here</strong>}
                  {note && <strong className={state === "end" ? "sp-stop" : "sp-here"}> · {note}</strong>}
                  {state === "na" && <span className="muted"> · Not applicable</span>}</span>
                <span className="stage-badge">{s.stage}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {ending && endIdx < 0 && <p className="muted" style={{ margin: 0 }}>The step where this request closed is not in its history.</p>}
    </aside>
  );
}
