import { addBaseline, addReport, approveBaseline } from "./controlsActions";
import { date, dayTime, qar } from "@/lib/format";

type Person = { full_name: string; email: string } | null;
export type Baseline = { id: string; version: number; bac: number; baseline_start: string; baseline_finish: string; reason: string; entered_by: string;
  entered_at: string; approved_at: string | null; enterer: Person; approver: Person };
export type Report = { id: string; baseline_id?: string | null; status_date: string; pv: number; ev: number; ac: number; etc_bottom_up: number | null;
  forecast_finish: string | null; evidence: string; entered_at: string; enterer: Person };

const who = (p: Person) => p?.full_name || p?.email || "";
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Qatar" });

export default function Controls({ id, baselines, reports, canEnter, canEnterReport, canApprove, me }: {
  id: string; baselines: Baseline[]; reports: Report[]; canEnter: boolean; canEnterReport: boolean; canApprove: boolean; me: string;
}) {
  return (
    <div className="form">
      <p className="muted" style={{ margin: 0 }}>Cost and programme baseline approved by EMO, then dated progress reports from HAI. Records are never edited: a change is a new baseline version or a newer report. Visible to HAI, EMO, Finance and the department head.</p>

      <h3>Baselines</h3>
      {!baselines.length ? <p className="muted">No baseline yet. Until one is approved, the header shows the requested estimate and "Awaiting approved baseline".</p> : (
        <div className="scroll"><table>
          <thead><tr><th>Version</th><th>BAC</th><th>Start to finish</th><th>Reason</th><th>Entered</th><th>Approved</th></tr></thead>
          <tbody>{baselines.map((b) => (
            <tr key={b.id}><td>v{b.version}</td><td>{qar(b.bac)}</td><td>{date(b.baseline_start)} to {date(b.baseline_finish)}</td>
              <td style={{ whiteSpace: "pre-wrap" }}>{b.reason}</td><td>{who(b.enterer)}<div className="muted">{dayTime(b.entered_at)}</div></td>
              <td>{b.approved_at ? <>{who(b.approver)}<div className="muted">{dayTime(b.approved_at)}</div></> :
                canApprove && b.entered_by !== me ? (
                  <form action={approveBaseline}><input type="hidden" name="id" value={id} /><input type="hidden" name="baseline" value={b.id} />
                    <button type="submit">Approve v{b.version}</button></form>) : <span className="muted">Waiting for EMO</span>}</td></tr>
          ))}</tbody></table></div>
      )}
      {canEnter && (
        <details><summary>Enter a {baselines.length ? "new baseline version (change control)" : "baseline"}</summary>
          <form action={addBaseline} className="form" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={id} />
            <div className="grid2">
              <label>BAC, budget at completion (QAR)<input name="bac" inputMode="decimal" required /></label>
              <label>Baseline start<input name="baseline_start" type="date" required /></label>
              <label>Baseline finish<input name="baseline_finish" type="date" required /></label>
            </div>
            <label>Reason or approved change reference<textarea name="reason" required rows={2} placeholder="e.g. Initial baseline from approved programme rev 0, or CO-003 approved by EMO" /></label>
            <div><button type="submit">Save for EMO approval</button></div>
          </form>
        </details>
      )}

      <h3>Progress reports</h3>
      {!reports.length ? <p className="muted">No progress report yet.</p> : (
        <div className="scroll"><table>
          <thead><tr><th>Status date</th><th>Baseline</th><th>PV</th><th>EV</th><th>AC</th><th>ETC (HAI forecast)</th><th>Forecast finish</th><th>Evidence</th><th>Entered</th></tr></thead>
          <tbody>{reports.map((r) => (
            <tr key={r.id}><td>{date(r.status_date)}</td><td>{(() => { const b = baselines.find((x) => x.id === r.baseline_id); return b ? `v${b.version}` : "n/a"; })()}</td><td>{qar(r.pv)}</td><td>{qar(r.ev)}</td><td>{qar(r.ac)}</td>
              <td>{r.etc_bottom_up != null ? qar(r.etc_bottom_up) : <span className="muted">Not given, EAC uses BAC / CPI</span>}</td><td>{date(r.forecast_finish)}</td>
              <td style={{ whiteSpace: "pre-wrap" }}>{r.evidence}</td><td>{who(r.enterer)}<div className="muted">{dayTime(r.entered_at)}</div></td></tr>
          ))}</tbody></table></div>
      )}
      {canEnterReport && (
        <details><summary>Enter a progress report</summary>
          <form action={addReport} className="form" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={id} />
            <div className="grid2">
              <label>Status date<input name="status_date" type="date" required defaultValue={today()} /></label>
              <label>PV, planned value to date (QAR)<input name="pv" inputMode="decimal" required /></label>
              <label>EV, earned value to date (QAR)<input name="ev" inputMode="decimal" required /></label>
              <label>AC, actual accrued cost to date (QAR)<input name="ac" inputMode="decimal" required /></label>
              <label>ETC, HAI forecast cost to finish (QAR, optional)<input name="etc_bottom_up" inputMode="decimal" placeholder="Empty: EAC uses BAC / CPI" /></label>
              <label>Forecast finish (programme)<input name="forecast_finish" type="date" /></label>
            </div>
            <label>Evidence<textarea name="evidence" required rows={2} placeholder="e.g. Programme update rev 4, IPC 03 certified, cost report Nov" /></label>
            <div><button type="submit">Save report</button></div>
          </form>
        </details>
      )}
    </div>
  );
}
