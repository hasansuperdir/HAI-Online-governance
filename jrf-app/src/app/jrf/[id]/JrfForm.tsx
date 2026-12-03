"use client";
import { useState } from "react";
import { saveJrfForm } from "./formActions";

export type JrfFields = {
  scope_of_work: string; requirements: string; schedule_notes: string; target_completion: string | null;
  target_fixed: boolean; benefit_justification: string; budget_mode: string | null; budget_code_id: string | null;
  budget_amount: number | null; expense: string | null; non_revenue: boolean; compliance_justification: string;
  life_cycle_cost: number | null; estimated_cost: number | null; discount_rate: number | null; npv: number | null;
  irr_pct: number | null; payback_years: number | null; roi_pct: number | null; funding: string | null;
};
export type BudgetCode = { id: string; code: string; description: string; approved_amount: number; committed_amount: number; expense: string };

const v = (n: number | null) => (n == null ? "" : String(n));

export default function JrfForm({ id, j, codes }: { id: string; j: JrfFields; codes: BudgetCode[] }) {
  const [mode, setMode] = useState(j.budget_mode ?? "");
  const [nonRev, setNonRev] = useState(j.non_revenue);
  const [expense, setExpense] = useState(j.expense ?? "");
  const shown = codes.filter((c) => !expense || c.expense === expense);
  return (
    <form className="form" action={saveJrfForm}>
      <input type="hidden" name="id" value={id} />
      <label>Scope of work *<textarea name="scope_of_work" maxLength={4000} defaultValue={j.scope_of_work} rows={6} placeholder="What must be delivered. At handover the work is checked against this text." /></label>
      <label>Requirements<textarea name="requirements" defaultValue={j.requirements} placeholder="Standards, constraints, access, working hours, authority needs" /></label>
      <div className="grid2">
        <label>Target completion *<input type="date" name="target_completion" defaultValue={j.target_completion ?? ""} /></label>
        <label className="row" style={{ alignSelf: "end" }}><input type="checkbox" name="target_fixed" defaultChecked={j.target_fixed} /> The date is fixed (event, legal deadline)</label>
      </div>
      <label>Schedule notes<input name="schedule_notes" defaultValue={j.schedule_notes} placeholder="e.g. must be done before summer, only on weekends" /></label>
      <label>Benefit / justification *<textarea maxLength={4000} name="benefit_justification" defaultValue={j.benefit_justification} placeholder="Why the company should spend on this" /></label>

      <fieldset className="card form" style={{ background: "transparent" }}>
        <legend><strong>Budget</strong></legend>
        <div className="grid2">
          <label>Is it in the approved budget? *
            <select name="budget_mode" value={mode} onChange={(e) => setMode(e.target.value)} required>
              <option value="">Choose</option>
              <option value="budgeted">Yes, budgeted</option>
              <option value="unbudgeted">No, unbudgeted</option>
            </select>
          </label>
          <label>Expense type
            <select name="expense" value={expense} onChange={(e) => setExpense(e.target.value)}>
              <option value="">Choose</option>
              <option value="capex">CAPEX</option>
              <option value="opex">OPEX</option>
            </select>
          </label>
        </div>

        <fieldset className="grid2 bare" hidden={mode !== "budgeted"} disabled={mode !== "budgeted"}>
            <label>Budget code *
              <select name="budget_code_id" defaultValue={j.budget_code_id ?? ""}>
                <option value="">{shown.length ? "Choose" : codes.length ? "No code of this expense type: change the type or ask Finance" : "No budget codes yet: ask Finance"}</option>
                {shown.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} {c.description}, {c.expense.toUpperCase()} (remaining QAR {(c.approved_amount - c.committed_amount).toLocaleString("en-GB")})
                  </option>
                ))}
              </select>
            </label>
            <label>Amount needed (QAR) *<input name="budget_amount" inputMode="decimal" defaultValue={v(j.budget_amount)} required /></label>
          </fieldset>

        <fieldset className="form bare" hidden={mode !== "unbudgeted"} disabled={mode !== "unbudgeted"}>
            <p className="muted">Unbudgeted work needs Finance approval after EMO.</p>
            <div className="grid2">
              <label>Estimated cost (QAR) *<input name="estimated_cost" inputMode="decimal" defaultValue={v(j.estimated_cost)} required /></label>
              <label>Funding source *
                <select name="funding" defaultValue={j.funding ?? ""} required>
                  <option value="">Choose</option>
                  <option value="supplementary_budget">Supplementary budget</option>
                  <option value="reallocation">Reallocation from another budget line</option>
                </select>
              </label>
            </div>
            <label className="row"><input type="checkbox" name="non_revenue" checked={nonRev} onChange={(e) => setNonRev(e.target.checked)} /> Non-revenue: HSE, authority or legal obligation (no business case)</label>
            <fieldset className="grid2 bare" hidden={!nonRev} disabled={!nonRev}>
                <label>Compliance / risk justification *<textarea name="compliance_justification" defaultValue={j.compliance_justification} required placeholder="Which obligation, which authority, what happens if not done" /></label>
                <label>Life-cycle cost (QAR)<input name="life_cycle_cost" inputMode="decimal" defaultValue={v(j.life_cycle_cost)} /></label>
            </fieldset>
            <fieldset className="grid2 bare" hidden={nonRev} disabled={nonRev}>
                <label>Discount rate % (minimum 8) *<input name="discount_rate" type="number" step="0.01" min={8} defaultValue={v(j.discount_rate)} required /></label>
                <label>NPV (QAR) *<input name="npv" inputMode="decimal" defaultValue={v(j.npv)} required /></label>
                <label>IRR % *<input name="irr_pct" type="number" step="0.01" defaultValue={v(j.irr_pct)} required /></label>
                <label>Payback (years) *<input name="payback_years" type="number" step="0.1" min={0} defaultValue={v(j.payback_years)} required /></label>
                <label>ROI % *<input name="roi_pct" type="number" step="0.01" defaultValue={v(j.roi_pct)} required /></label>
            </fieldset>
        </fieldset>
      </fieldset>
      <div className="row"><button type="submit">Save form</button><span className="muted">Saving does not submit. Then use "Sign and submit" in Your action. Values on a hidden panel are kept on screen but not saved.</span></div>
    </form>
  );
}
