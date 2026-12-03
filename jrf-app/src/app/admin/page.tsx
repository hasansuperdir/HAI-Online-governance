import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { saveDepartment, savePerson } from "./actions";
import { AddPerson, ResetButton } from "./OneTimePassword";
import { ROLE_LABEL } from "./labels";

export default async function Admin({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const { error, ok } = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: me } = await supabase.from("user_roles").select("role").eq("user_id", user!.id).eq("role", "admin").maybeSingle();
  if (!me) notFound();

  const [{ data: departments }, { data: people }, { data: roles }] = await Promise.all([
    supabase.from("departments").select("id, code, name, head_id").order("code"),
    supabase.from("profiles").select("id, email, full_name, designation, department_id, is_active, must_change_password").order("full_name"),
    supabase.from("user_roles").select("user_id, role"),
  ]);
  const rolesOf = (id: string) => new Set((roles ?? []).filter((r) => r.user_id === id).map((r) => r.role as string));

  return (
    <>
      <h1>Admin</h1>
      {error && <p className="card error">{error}</p>}
      {ok && <p className="card">{ok}</p>}

      <section className="card">
        <h2>Add a person</h2>
        <p className="muted">The account is created at once and nobody is emailed. You get a one-time password to hand over; the person chooses their own at first sign-in.</p>
        <AddPerson departments={departments ?? []} />
      </section>

      <section className="card">
        <h2>Departments</h2>
        <p className="muted">The head evaluates requests from the department and completes the Job Request Form.</p>
        <div className="scroll"><table>
          <thead><tr><th>Code</th><th>Name</th><th>Head</th><th></th></tr></thead>
          <tbody>
            {departments?.map((d) => (
              <tr key={d.id}>
                <td colSpan={4} style={{ padding: 0 }}>
                  <form action={saveDepartment} className="row" style={{ padding: "8px 0" }}>
                    <input type="hidden" name="id" value={d.id} />
                    <input name="code" defaultValue={d.code} maxLength={3} style={{ width: 70 }} aria-label="Code" />
                    <input name="name" defaultValue={d.name} aria-label="Name" />
                    <select name="head_id" defaultValue={d.head_id ?? ""} aria-label="Head">
                      <option value="">No head yet</option>
                      {people?.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
                    </select>
                    <button type="submit" className="back">Save</button>
                  </form>
                </td>
              </tr>
            ))}
            <tr><td colSpan={4} style={{ padding: 0 }}>
              <form action={saveDepartment} className="row" style={{ padding: "8px 0" }}>
                <input name="code" placeholder="FAC" maxLength={3} minLength={3} pattern="[A-Za-z]{3}" required style={{ width: 70 }} aria-label="New code" />
                <input name="name" placeholder="Department name" required minLength={2} aria-label="New name" />
                <select name="head_id" defaultValue="" aria-label="New head">
                  <option value="">No head yet</option>
                  {people?.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
                </select>
                <button type="submit">Add department</button>
              </form>
            </td></tr>
          </tbody>
        </table></div>
      </section>

      <section className="card">
        <h2>People ({people?.length ?? 0})</h2>
        <div className="form">
          {people?.map((p) => {
            const r = rolesOf(p.id);
            const heads = departments?.filter((d) => d.head_id === p.id).map((d) => d.code) ?? [];
            return (
              <div key={p.id} className="card" style={{ padding: 12, opacity: p.is_active ? 1 : 0.6 }}>
                <form action={savePerson} className="form">
                  <input type="hidden" name="id" value={p.id} />
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{p.email}</strong>
                    <span className="muted">
                      {heads.length ? `Head of ${heads.join(", ")}. ` : ""}
                      {p.must_change_password ? "Has not chosen a password yet." : ""}
                    </span>
                  </div>
                  <div className="grid2">
                    <label>Full name<input name="full_name" defaultValue={p.full_name} /></label>
                    <label>Position<input name="designation" defaultValue={p.designation} /></label>
                    <label>Department
                      <select name="department_id" defaultValue={p.department_id ?? ""}>
                        <option value="">None</option>
                        {departments?.map((d) => <option key={d.id} value={d.id}>{d.code} {d.name}</option>)}
                      </select>
                    </label>
                    <label className="row" style={{ alignSelf: "end" }}><input type="checkbox" name="is_active" defaultChecked={p.is_active} /> Active (untick to stop this person acting on any request or raising new ones)</label>
                  </div>
                  <div className="row">
                    {Object.entries(ROLE_LABEL).map(([k, l]) => (
                      <label key={k} className="row"><input type="checkbox" name={`role_${k}`} defaultChecked={r.has(k)} /> {l}</label>
                    ))}
                  </div>
                  <div className="row"><button type="submit" className="back">Save</button></div>
                </form>
                <div className="row" style={{ marginTop: 8 }}><ResetButton userId={p.id} email={p.email} /></div>
              </div>
            );
          })}
        </div>
        <p className="muted">Department heads are set in the Departments table above.</p>
      </section>
    </>
  );
}
