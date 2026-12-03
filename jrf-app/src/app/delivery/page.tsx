import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { STATUS_LABEL, CLOSED, type Status } from "@/lib/workflow";
import { stageName } from "@/lib/lifecycle";
import { date, dayTime, isOverdue } from "@/lib/format";
import { addModuleAdmin, removeModuleAdmin } from "./actions";

type Row = { jrf_id: string; jrf_no: string; project_code: string | null; project_name: string; department_id: string; department_name: string;
  lead_id: string | null; lead_name: string | null; current_riba_stage: number | null; status: Status; waiting_for: string | null; due_at: string | null;
  forecast_finish: string | null; eta: string | null };

export default async function DeliveryRegister({ searchParams }: {
  searchParams: Promise<{ q?: string; stage?: string; lead?: string; dept?: string; state?: string; overdue?: string; error?: string; ok?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", user.id);
  const isAppAdmin = Boolean(roles?.some((r) => r.role === "admin"));
  const isHai = Boolean(roles?.some((r) => r.role === "hai"));
  const { data: isModAdmin } = await supabase.rpc("is_delivery_admin", { uid: user.id });
  if (!isHai && !isModAdmin) notFound();

  const { data: all, error } = await supabase.from("delivery_register").select("*").order("jrf_no", { ascending: false });
  const rows = (all ?? []) as Row[];
  const q = (sp.q ?? "").trim().toLowerCase();
  const list = rows.filter((r) =>
    (!q || [r.jrf_no, r.project_code, r.project_name, r.department_name, r.lead_name].some((v) => v?.toLowerCase().includes(q)))
    && (!sp.stage || String(r.current_riba_stage) === sp.stage)
    && (!sp.lead || r.lead_id === sp.lead)
    && (!sp.dept || r.department_id === sp.dept)
    && (!sp.state || (sp.state === "open" ? !CLOSED.includes(r.status) : CLOSED.includes(r.status)))
    && (!sp.overdue || (!CLOSED.includes(r.status) && isOverdue(r.due_at))));
  const leads = [...new Map(rows.filter((r) => r.lead_id).map((r) => [r.lead_id!, r.lead_name ?? ""])).entries()];
  const depts = [...new Map(rows.map((r) => [r.department_id, r.department_name])).entries()];

  const { data: admins } = isAppAdmin
    ? await supabase.from("delivery_admins").select("user_id, added_at, person:profiles!delivery_admins_user_id_fkey(full_name, email)")
    : { data: null };
  const { data: haiPeople } = isAppAdmin
    ? await supabase.from("user_roles").select("user_id, person:profiles!user_roles_user_id_fkey(full_name, email, is_active)").eq("role", "hai")
    : { data: null };

  return (
    <>
      <h1>Project Delivery</h1>
      <p className="muted" style={{ marginTop: 0 }}>HAI only. Projects you are a member of{isModAdmin ? ", and all projects as a module administrator" : ""}. Working records here stay inside HAI until published to the shared JRF.</p>
      {sp.error && <p className="card error" role="alert">{sp.error}</p>}
      {sp.ok && <p className="card" role="status">{sp.ok}</p>}
      <form className="card form" method="get">
        <div className="grid2">
          <label>Search<input name="q" defaultValue={sp.q} placeholder="JRF number, code, name, department, lead" /></label>
          <label>Stage<select name="stage" defaultValue={sp.stage ?? ""}><option value="">Any</option>{[2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{stageName(n)}</option>)}</select></label>
          <label>HAI lead<select name="lead" defaultValue={sp.lead ?? ""}><option value="">Any</option>{leads.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
          <label>Department<select name="dept" defaultValue={sp.dept ?? ""}><option value="">Any</option>{depts.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
          <label>Status<select name="state" defaultValue={sp.state ?? ""}><option value="">Any</option><option value="open">Open</option><option value="closed">Completed or closed</option></select></label>
          <label className="row" style={{ alignItems: "center", gap: 8 }}><input type="checkbox" name="overdue" value="1" defaultChecked={Boolean(sp.overdue)} style={{ width: "auto" }} /> Overdue actions only</label>
        </div>
        <div><button type="submit">Filter</button> <Link href="/delivery">Clear</Link></div>
      </form>

      <section className="card">
        {error ? <p className="error">The project register could not be loaded. Refresh the page.</p>
          : !rows.length ? <p className="muted">No projects yet. A workspace opens when HAI accepts a request for delivery, and you see it once you are a member.</p>
          : !list.length ? <p className="muted">No project matches these filters.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>JRF / code</th><th>Project</th><th>Department</th><th>HAI lead</th><th>Stage</th><th>Forecast finish</th><th>Next action</th></tr></thead>
            <tbody>{list.map((r) => {
              const late = !CLOSED.includes(r.status) && isOverdue(r.due_at);
              return (
                <tr key={r.jrf_id}>
                  <td><Link href={`/delivery/${r.jrf_id}`}>{r.jrf_no}{r.project_code ? ` · ${r.project_code}` : ""}</Link></td>
                  <td>{r.project_name}</td>
                  <td>{r.department_name}</td>
                  <td>{r.lead_name ?? <span className="muted">Not assigned</span>}</td>
                  <td>{r.current_riba_stage != null ? stageName(r.current_riba_stage) : ""}<div className="muted">{STATUS_LABEL[r.status]}</div></td>
                  <td>{date(r.forecast_finish ?? r.eta) || <span className="muted">Not reported</span>}{!r.forecast_finish && r.eta ? <div className="muted">Programme ETA</div> : null}</td>
                  <td>{CLOSED.includes(r.status) ? <span className="muted">None</span> : <>{r.waiting_for}<div className={late ? "overdue" : "muted"}>{late ? "Overdue: " : ""}{dayTime(r.due_at)}</div></>}</td>
                </tr>);
            })}</tbody></table></div>
        )}
      </section>

      {isAppAdmin && (
        <details className="card sec" id="admins">
          <summary><h2>Module administrators</h2><span className="sec-status">{admins?.length ?? 0} besides app admins</span><span className="chev" aria-hidden>›</span></summary>
          <div className="sec-body">
            <p className="muted" style={{ margin: 0 }}>Module administrators see every project and assign members. App admins are always module administrators.</p>
            {Boolean(admins?.length) && <ul>{admins!.map((a) => {
              const p = a.person as unknown as { full_name: string; email: string } | null;
              return (<li key={a.user_id}>{p?.full_name || p?.email} <form action={removeModuleAdmin} style={{ display: "inline" }}>
                <input type="hidden" name="user_id" value={a.user_id} /><button type="submit" className="back">Remove</button></form></li>);
            })}</ul>}
            <form action={addModuleAdmin} className="row" style={{ gap: 8 }}>
              <select name="user_id" required defaultValue=""><option value="" disabled>Choose HAI staff</option>
                {(haiPeople ?? []).map((h) => { const p = h.person as unknown as { full_name: string; email: string; is_active: boolean } | null;
                  return p?.is_active ? <option key={h.user_id} value={h.user_id}>{p.full_name || p.email}</option> : null; })}
              </select>
              <button type="submit">Add</button>
            </form>
          </div>
        </details>
      )}
    </>
  );
}
