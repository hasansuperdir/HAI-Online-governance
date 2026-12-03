import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

async function addCode(f: FormData) {
  "use server";
  const supabase = await supabaseServer();
  const dept = String(f.get("department_id") || "");
  const amount = Number(String(f.get("approved_amount") || "").replace(/[,\s]/g, ""));
  const seqN = Number(f.get("seq"));
  const fyN = Number(f.get("fiscal_year"));
  const problem = !dept ? "Choose a department."
    : !Number.isFinite(amount) || amount <= 0 ? "Approved amount must be a number above zero."
    : !Number.isInteger(seqN) || seqN < 1 || seqN > 999 ? "Line number must be a whole number from 1 to 999."
    : !Number.isInteger(fyN) || fyN < 2020 || fyN > 2099 ? "Fiscal year must be between 2020 and 2099."
    : !String(f.get("description") || "").trim() ? "Description is required." : "";
  if (problem) redirect("/budget?error=" + encodeURIComponent(problem));
  const { data: d } = await supabase.from("departments").select("code").eq("id", dept).single();
  const fy = Number(f.get("fiscal_year"));
  const exp = String(f.get("expense"));
  const seq = String(f.get("seq")).padStart(3, "0");
  const code = `${d?.code}-FY${String(fy).slice(-2)}-${exp === "capex" ? "C" : "O"}-${seq}`;
  const { error } = await supabase.from("budget_codes").insert({
    code, department_id: dept, fiscal_year: fy, expense: exp,
    description: String(f.get("description") || "").trim(),
    gl_account: String(f.get("gl_account") || "").trim(),
    approved_amount: amount,
  });
  revalidatePath("/budget");
  redirect("/budget?" + (error ? "error=" + encodeURIComponent(error.message.includes("duplicate") ? `${code} already exists` : error.message) : "ok=" + encodeURIComponent(`${code} added`)));
}

export default async function Budget({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const { error, ok } = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: mine } = await supabase.from("user_roles").select("role").eq("user_id", user!.id).in("role", ["finance", "admin"]);
  if (!mine?.length) notFound();
  const [{ data: depts }, { data: codes }] = await Promise.all([
    supabase.from("departments").select("id, code, name").order("code"),
    supabase.from("budget_codes").select("id, code, description, gl_account, fiscal_year, expense, approved_amount, committed_amount, department:departments(code)").order("code"),
  ]);
  const year = new Date().getFullYear();
  return (
    <>
      <h1>Budget codes</h1>
      {error && <p className="card error">{error}</p>}
      {ok && <p className="card">{ok}</p>}
      <section className="card">
        <h2>Add a budget line</h2>
        <p className="muted">Code format: DEPT-FYyy-C/O-nnn, e.g. MIP-FY26-C-014 (C = CAPEX, O = OPEX). The code is built from your choices.</p>
        <form className="form" action={addCode}>
          <div className="grid2">
            <label>Department<select name="department_id" required>{depts?.map((d) => <option key={d.id} value={d.id}>{d.code} {d.name}</option>)}</select></label>
            <label>Fiscal year<input name="fiscal_year" type="number" defaultValue={year} min={2020} max={2099} required /></label>
            <label>Type<select name="expense"><option value="capex">CAPEX</option><option value="opex">OPEX</option></select></label>
            <label>Line number (1 to 999)<input name="seq" type="number" min={1} max={999} required /></label>
            <label>Description<input name="description" required placeholder="e.g. HVAC replacement, Tower A" /></label>
            <label>GL account<input name="gl_account" /></label>
            <label>Approved amount (QAR)<input name="approved_amount" inputMode="decimal" required /></label>
          </div>
          <div><button type="submit">Add</button></div>
        </form>
      </section>
      <section className="card">
        <h2>Budget lines</h2>
        {!codes?.length ? <p className="muted">None yet.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Code</th><th>Description</th><th>GL</th><th>Approved</th><th>Committed</th><th>Remaining</th></tr></thead>
            <tbody>{codes.map((c) => (
              <tr key={c.id}><td>{c.code}</td><td>{c.description}</td><td>{c.gl_account}</td>
                <td>{Number(c.approved_amount).toLocaleString("en-GB")}</td>
                <td>{Number(c.committed_amount).toLocaleString("en-GB")}</td>
                <td>{(Number(c.approved_amount) - Number(c.committed_amount)).toLocaleString("en-GB")}</td></tr>
            ))}</tbody></table></div>
        )}
      </section>
    </>
  );
}
