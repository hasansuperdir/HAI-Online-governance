import { recordStage } from "./lifecycleActions";
import { STAGES } from "@/lib/lifecycle";
import { date, dayTime } from "@/lib/format";

export type StageEvent = { id: string; stage: number; kind: string; occurred_on: string; owner: string; reason: string;
  disposition: string; evidence: string; created_at: string; actor: { full_name: string; email: string } | null };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Qatar" });
const KIND: Record<string, string> = { entered: "Entered", completed: "Completed", skipped: "Skipped" };
// Stage 8 records disposal initiated and completed; a Stage 7 skip is a documented exception.
export const kindLabel = (stage: number, kind: string) =>
  stage === 8 ? (kind === "completed" ? "Disposal completed" : kind === "entered" ? "Disposal initiated" : KIND[kind])
  : stage === 7 && kind === "skipped" ? "Skipped (documented exception)" : KIND[kind];

function StageForm({ id, stages, section, kinds, defaultOwner, endOfLife }: {
  id: string; stages: number[]; section: string; kinds: string[]; defaultOwner: string; endOfLife?: boolean;
}) {
  return (
    <form action={recordStage} className="form">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="section" value={section} />
      <div className="grid2">
        <label>Stage<select name="stage" required>{stages.map((s) => <option key={s} value={s}>Stage {s} · {STAGES[s].name}</option>)}</select></label>
        <label>Record<select name="kind" required>{kinds.map((k) => <option key={k} value={k}>{kindLabel(stages[0], k)}</option>)}</select></label>
        <label>Date<input type="date" name="occurred_on" required defaultValue={today()} /></label>
        <label>Owner<input name="owner" required defaultValue={defaultOwner} maxLength={120} /></label>
      </div>
      {endOfLife && <label>Disposition (required for end of life)<input name="disposition" maxLength={300} placeholder="e.g. Disposed, sold, demolished, retired" /></label>}
      <label>Reason (required when skipped{stages.includes(7) ? ", e.g. why owner use did not happen" : ""})<textarea name="reason" rows={2} maxLength={1000} placeholder="Why this stage does not apply, or a note" /></label>
      <label>Evidence{endOfLife ? " (required for end of life)" : ""}<input name="evidence" maxLength={300} placeholder="Document reference, certificate, letter" /></label>
      <div><button type="submit">Record</button></div>
    </form>
  );
}

export function StageList({ current, events }: { current: number | null; events: StageEvent[] }) {
  const recorded = new Map<number, StageEvent>();
  events.forEach((e) => recorded.set(e.stage, e));
  return (
    <ol className="stage-list">
      {STAGES.map((s) => {
        const ev = recorded.get(s.n);
        const state = current == null ? "todo" : s.n < current ? "done" : s.n === current ? "now" : "todo";
        return (
          <li key={s.n} className={state}>
            <span className="stage-no">{s.n}</span>
            <span><strong>{s.name}</strong>{state === "now" && <strong className="sp-here"> · current</strong>}<br />
              <span className="muted">{s.hai}</span>
              {ev && <><br /><span>{kindLabel(ev.stage, ev.kind)} {date(ev.occurred_on)}, owner {ev.owner}{ev.reason ? `. ${ev.reason}` : ""}</span></>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function StageEvents({ events }: { events: StageEvent[] }) {
  if (!events.length) return null;
  return (
    <div className="scroll"><table>
      <thead><tr><th>Stage</th><th>Record</th><th>Date</th><th>Owner</th><th>Reason, disposition, evidence</th><th>Entered by</th></tr></thead>
      <tbody>{events.map((e) => (
        <tr key={e.id}><td>{e.stage}</td><td>{kindLabel(e.stage, e.kind)}</td><td>{date(e.occurred_on)}</td><td>{e.owner}</td>
          <td style={{ whiteSpace: "pre-wrap" }}>{[e.reason, e.disposition, e.evidence].filter(Boolean).join(" · ")}</td>
          <td>{e.actor?.full_name || e.actor?.email}<div className="muted">{dayTime(e.created_at)}</div></td></tr>
      ))}</tbody></table></div>
  );
}

export { StageForm };
