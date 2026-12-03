import type { Status } from "@/lib/workflow";

type Step = { key: string; label: string; who: string };

// Where each status sits on the request's path.
const STEP_OF: Partial<Record<Status, string>> = {
  draft: "request", returned_to_originator: "request",
  head_review: "head", head_preparing: "jrf", returned_to_head: "jrf",
  legal_review: "legal", emo_review: "emo", finance_review: "finance",
  hai_review: "hai", active: "project", emo_decision: "project",
  handover_review: "handover", completed: "done",
};

// Statuses that close the request at a step before Completed: that step is the endpoint,
// earlier steps keep their ticks, later steps are not applicable.
const ENDPOINT: Partial<Record<Status, { step: string; note: string }>> = {
  closed_covered: { step: "hai", note: "Closed: already covered" },
};

export default function StatusPanel(props: {
  jrfNo: string; status: Status; statusLabel: string; waitingFor: string; respondBy: string; overdue: boolean;
  priorityLegal: boolean; unbudgeted: boolean; beforeSuspend: Status | null; closed: boolean; hasAction: boolean;
}) {
  const steps: Step[] = [
    { key: "request", label: "Request raised", who: "Originator" },
    { key: "head", label: "Head evaluates", who: "Department head" },
    { key: "jrf", label: "JRF filled and signed", who: "Department head" },
    ...(props.priorityLegal ? [{ key: "legal", label: "Legal verifies", who: "Legal" }] : []),
    { key: "emo", label: "EMO approves", who: "EMO" },
    ...(props.unbudgeted ? [{ key: "finance", label: "Finance approves", who: "Finance" }] : []),
    { key: "hai", label: "HAI feasibility", who: "HAI" },
    { key: "project", label: "Project stages (RIBA)", who: "HAI" },
    { key: "handover", label: "Handover acceptance", who: "Department head" },
    { key: "done", label: "Completed", who: "" },
  ];
  const effective = props.status === "suspended" ? props.beforeSuspend : props.status;
  const end = ENDPOINT[props.status];
  const currentKey = end ? end.step : effective ? STEP_OF[effective] : undefined;
  const cur = currentKey ? steps.findIndex((s) => s.key === currentKey) : -1;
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
          const state = end
            ? (i <= cur ? "done" : "na")
            : props.status === "completed" || (cur >= 0 && i < cur) ? "done" : i === cur ? "now" : "todo";
          return (
            <li key={s.key} className={`step-${state}`}>
              <span className="dot" aria-hidden>{state === "done" ? "✓" : ""}</span>
              <span>{s.label}{s.who && <span className="muted"> · {s.who}</span>}{state === "now" && <strong className="sp-here"> ← here</strong>}
                {end && i === cur && <strong className="sp-here"> · {end.note}</strong>}
                {state === "na" && <span className="muted"> · Not applicable</span>}</span>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
