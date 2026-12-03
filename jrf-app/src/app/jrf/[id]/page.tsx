import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { transition } from "@/app/actions";
import Uploader from "@/components/Uploader";
import StatusPanel from "@/components/StatusPanel";
import JrfForm, { type JrfFields, type BudgetCode } from "./JrfForm";
import { saveProjectIdentity, saveRequest } from "./formActions";

const qar = (n: number | null | undefined) => (n == null ? "" : `QAR ${Number(n).toLocaleString("en-GB")}`);
const FUNDING: Record<string, string> = { supplementary_budget: "Supplementary budget", reallocation: "Reallocation" };
import { ACTIONS, CLOSED, EMO_ACTIONS, HOLDER_LABEL, PRIORITY_LABEL, STATUS_LABEL, type Action, type Holder, type Status } from "@/lib/workflow";

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "");
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");

function ActionForm({ id, actions }: { id: string; actions: Action[] }) {
  return (
    <form className="form">
      <input type="hidden" name="id" value={id} />
      <label>Comment or reason<textarea id="comment" name="comment" placeholder="Required when returning, rejecting, suspending or cancelling" /></label>
      <div className="row">
        {actions.map((a) => (
          <button key={a.key} className={a.tone === "go" ? "" : a.tone} type="submit" formAction={transition.bind(null, a.key)}>{a.label}</button>
        ))}
      </div>
    </form>
  );
}

export default async function JrfPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }) {
  const { id } = await params;
  const { error, ok } = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: o } = await supabase.from("jrf_overview").select("*").eq("id", id).maybeSingle();
  if (!o) notFound();
  const [{ data: j }, { data: events }, { data: cos }, { data: roles }, { data: holderCheck }] = await Promise.all([
    supabase.from("jrfs").select("*, originator:profiles!jrfs_originator_id_fkey(full_name, email), signer:profiles!jrfs_head_signed_by_fkey(full_name, email), budget_code:budget_codes(code, description, gl_account)").eq("id", id).single(),
    supabase.from("jrf_events").select("id, action, from_status, to_status, comment, created_at, actor:profiles!jrf_events_actor_id_fkey(full_name, email)").eq("jrf_id", id).order("id"),
    supabase.from("change_orders").select("co_no, description, status, determined_amount, determined_days").eq("jrf_id", id).order("created_at"),
    supabase.from("user_roles").select("role").eq("user_id", user!.id),
    supabase.rpc("i_hold", { p_jrf: id }),
  ]);
  const { data: files } = await supabase.from("jrf_attachments")
    .select("id, path, file_name, size_bytes, status_at_upload, uploaded_at, uploader:profiles!jrf_attachments_uploaded_by_fkey(full_name, email)")
    .eq("jrf_id", id).order("uploaded_at");
  // Short-lived download links; the bucket is private.
  const signed = files?.length
    ? (await supabase.storage.from("jrf-files").createSignedUrls(files.map((f) => f.path), 600)).data ?? []
    : [];
  const linkFor = (path: string) => signed.find((s) => s.path === path)?.signedUrl;
  const status = o.status as Status;
  const iHold = holderCheck === true;
  const isEmo = Boolean(roles?.some((r) => r.role === "emo"));
  const toLegal = o.priority === "legal" && (status === "head_preparing" || status === "returned_to_head");
  const mine = (iHold ? ACTIONS[status] ?? [] : []).map((a) =>
    toLegal && (a.key === "submit" || a.key === "resubmit") ? { ...a, label: a.label.replace(/to EMO$/, "to Legal for verification") } : a);
  const submitted = !["draft", "returned_to_originator"].includes(status);
  const emo = isEmo && submitted ? EMO_ACTIONS(status) : [];
  const originator = j?.originator as unknown as { full_name: string; email: string } | null;
  const signer = j?.signer as unknown as { full_name: string; email: string } | null;
  const bcode = j?.budget_code as unknown as { code: string; description: string; gl_account: string } | null;
  const headEditing = iHold && (status === "head_preparing" || status === "returned_to_head");
  const haiNaming = iHold && status === "hai_review";
  const originatorEditing = iHold && (status === "draft" || status === "returned_to_originator");
  const { data: codes } = headEditing
    ? await supabase.from("budget_codes").select("id, code, description, approved_amount, committed_amount, expense").eq("department_id", o.department_id).order("code")
    : { data: [] as BudgetCode[] };
  const formStarted = Boolean(j?.scope_of_work || j?.budget_mode);
  const { data: bc } = j?.budget_mode === "budgeted" && j?.budget_code_id
    ? await supabase.rpc("budget_check", { p_jrf: id }).maybeSingle<{ approved: number; committed: number; claimed_by_others: number; remaining: number; requested: number | null; within: boolean }>()
    : { data: null };

  const waitingText = o.holder ? `${HOLDER_LABEL[o.holder as Exclude<Holder, null>]}${o.waiting_for ? `: ${o.waiting_for}` : status === "draft" ? ": submit the request to the department head" : ""}` : "Nobody (closed)";
  return (
    <div className="jrf-layout">
      <div className="jrf-main">
      <div>
        <p className="muted" style={{ margin: 0 }}>{o.jrf_no}{o.project_code ? ` is now project ${o.project_code}` : ""}</p>
        <h1>{o.project_name ?? o.title}</h1>
      </div>
      {error && <p className="card error">{error}</p>}
      {ok && <p className="card">{ok}</p>}
      <section className="card kv">
        <span className="muted">Status</span><span><strong>{STATUS_LABEL[status]}</strong></span>
        <span className="muted">Waiting for</span><span>{waitingText}</span>
        <span className="muted">Respond by</span><span className={o.due_at && new Date(o.due_at) < new Date() ? "overdue" : ""}>{CLOSED.includes(status) ? "" : day(o.due_at)}</span>
        <span className="muted">Priority</span><span><span className={`pill prio-${o.priority}`}>{PRIORITY_LABEL[o.priority as keyof typeof PRIORITY_LABEL]}</span> {j?.priority_reason}</span>
        <span className="muted">Department</span><span>{o.department_name}</span>
        <span className="muted">Originator</span><span>{originator?.full_name || originator?.email}</span>
        <span className="muted">RIBA stage</span><span>{o.current_riba_stage ?? "Not started"}</span>
        <span className="muted">Estimated finish</span><span className={o.eta_is_manual ? "manual" : ""}>{day(o.eta) || "Not planned yet"}{o.eta_is_manual ? " (set by HAI)" : ""}</span>
      </section>
      <section className="card"><h2>Request</h2>
        {originatorEditing ? (
          <form className="form" action={saveRequest}>
            <input type="hidden" name="id" value={id} />
            <label>Title<input name="title" required defaultValue={j?.title ?? ""} /></label>
            <label>What is needed and why <span className="muted">(up to 500 characters)</span>
              <textarea name="description" required maxLength={500} rows={7} defaultValue={j?.description ?? ""} /></label>
            <div><button type="submit">Save changes</button> <span className="muted">Save first, then submit below.</span></div>
          </form>
        ) : <p style={{ whiteSpace: "pre-wrap" }}>{j?.description}</p>}
      </section>

      {headEditing && (
        <section className="card"><h2>Job Request Form</h2>
          <p className="muted">You are the department head for this request. Complete the form, save it, then sign and submit it{o.priority === "legal" ? " to Legal, who verify the legal obligation before EMO" : " to EMO"}.</p>
          <JrfForm id={id} j={j as unknown as JrfFields} codes={(codes ?? []) as BudgetCode[]} />
        </section>
      )}
      {!headEditing && formStarted && (
        <section className="card"><h2>Job Request Form</h2>
          <div className="kv">
            <span className="muted">Scope of work</span><span style={{ whiteSpace: "pre-wrap" }}>{j?.scope_of_work}</span>
            {j?.requirements && <><span className="muted">Requirements</span><span style={{ whiteSpace: "pre-wrap" }}>{j.requirements}</span></>}
            <span className="muted">Target completion</span><span>{day(j?.target_completion ?? null)}{j?.target_fixed ? " (fixed date)" : ""}{j?.schedule_notes ? `. ${j.schedule_notes}` : ""}</span>
            <span className="muted">Justification</span><span style={{ whiteSpace: "pre-wrap" }}>{j?.benefit_justification}</span>
            <span className="muted">Budget</span><span>{j?.budget_mode === "budgeted" ? `Budgeted, ${bcode?.code ?? ""} ${bcode?.description ?? ""}${bcode?.gl_account ? `, GL ${bcode.gl_account}` : ""}` : j?.budget_mode === "unbudgeted" ? "Unbudgeted (needs Finance approval)" : ""}{j?.expense ? `, ${String(j.expense).toUpperCase()}` : ""}</span>
            {j?.budget_mode === "budgeted" && <><span className="muted">Amount requested</span><span>{qar(j.budget_amount)}</span></>}
            {bc && <>
              <span className="muted">Budget check</span>
              <span>
                <span className={bc.within ? "budget-ok" : "budget-over"}>{bc.within ? "✓ Within budget" : `✗ Over budget by ${qar(Number(bc.requested ?? 0) - Number(bc.remaining))}`}</span>
                <br />Approved {qar(bc.approved)}
                {Number(bc.committed) > 0 && <>, committed {qar(bc.committed)}</>}
                , claimed by other open requests {qar(bc.claimed_by_others)}
                , remaining before this request {qar(bc.remaining)}
                , remaining after {qar(Number(bc.remaining) - Number(bc.requested ?? 0))}
              </span>
            </>}
            {j?.budget_mode === "unbudgeted" && <>
              <span className="muted">Estimated cost</span><span>{qar(j.estimated_cost)}{j.funding ? `, funded by ${FUNDING[j.funding]}` : ""}</span>
              {j.non_revenue ? <>
                <span className="muted">Compliance / risk</span><span style={{ whiteSpace: "pre-wrap" }}>{j.compliance_justification}</span>
                <span className="muted">Life-cycle cost</span><span>{qar(j.life_cycle_cost)}</span>
              </> : <>
                <span className="muted">Business case</span><span>NPV {qar(j.npv)} at {j.discount_rate}%, IRR {j.irr_pct}%, payback {j.payback_years} years, ROI {j.roi_pct}%</span>
              </>}
            </>}
            {j?.head_signed_at && <><span className="muted">Signed by</span><span>{signer?.full_name || signer?.email}, {fmt(j.head_signed_at)}</span></>}
          </div>
        </section>
      )}
      {haiNaming && (
        <section className="card"><h2>Project identity</h2>
          <p className="muted">Give the project a code and a name before accepting it, e.g. A200, "Al Sadd Energy Efficiency on HVAC equipment".</p>
          <form className="form" action={saveProjectIdentity}>
            <input type="hidden" name="id" value={id} />
            <div className="grid2">
              <label>Project code<input name="project_code" defaultValue={j?.project_code ?? ""} required maxLength={20} /></label>
              <label>Project name<input name="project_name" defaultValue={j?.project_name ?? ""} required /></label>
            </div>
            <div><button type="submit" className="back">Save code and name</button></div>
          </form>
        </section>
      )}

      {mine.length > 0 && (<section className="card" id="action"><h2>Your action</h2><ActionForm id={id} actions={mine} /></section>)}
      {emo.length > 0 && (<section className="card"><h2>EMO powers</h2><ActionForm id={id} actions={emo} /></section>)}

      {Boolean(cos?.length) && (
        <section className="card"><h2>Change orders</h2><div className="scroll"><table>
          <thead><tr><th>No</th><th>Description</th><th>Status</th><th>Determined</th></tr></thead>
          <tbody>{cos!.map((c) => (<tr key={c.co_no}><td>{c.co_no}</td><td>{c.description}</td><td>{c.status.replace("_", " ")}</td>
            <td>{c.determined_amount != null ? `QAR ${Number(c.determined_amount).toLocaleString("en-GB")}` : ""}{c.determined_days != null ? `, ${c.determined_days} days` : ""}</td></tr>))}</tbody>
        </table></div></section>
      )}

      <section className="card"><h2>Documents</h2>
        {!files?.length ? <p className="muted">No documents yet.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>File</th><th>Added by</th><th>At step</th><th>Date</th></tr></thead>
            <tbody>{files.map((f) => {
              const up = f.uploader as unknown as { full_name: string; email: string } | null;
              const href = linkFor(f.path);
              return (<tr key={f.id}>
                <td>{href ? <a href={href} target="_blank" rel="noreferrer">{f.file_name}</a> : f.file_name} <span className="muted">({Math.max(1, Math.round(Number(f.size_bytes) / 1024))} KB)</span></td>
                <td>{up?.full_name || up?.email}</td>
                <td>{f.status_at_upload ? STATUS_LABEL[f.status_at_upload as Status] : ""}</td>
                <td>{fmt(f.uploaded_at)}</td></tr>);
            })}</tbody></table></div>
        )}
        {!CLOSED.includes(status) && <div style={{ marginTop: 12 }}><Uploader jrfId={id} /></div>}
        <p className="muted">Documents cannot be deleted once added. Upload a new version instead.</p>
      </section>

      <section className="card"><h2>History</h2>
        <ol className="timeline">{events?.map((e) => {
          const actor = e.actor as unknown as { full_name: string; email: string } | null;
          return (
            <li key={e.id}><strong>{actor?.full_name || actor?.email}</strong> <span className="muted">{fmt(e.created_at)}</span>
              <div>{e.action.replace("_", " ")}{e.to_status ? `: ${STATUS_LABEL[e.to_status as Status]}` : ""}</div>
              {e.comment && <div className="muted" style={{ whiteSpace: "pre-wrap" }}>{e.comment}</div>}
            </li>);
        })}</ol>
        {!events?.length && <p className="muted">Not submitted yet.</p>}
      </section>
      </div>
      <StatusPanel jrfNo={o.jrf_no} status={status} statusLabel={STATUS_LABEL[status]} waitingFor={waitingText}
        respondBy={CLOSED.includes(status) ? "" : day(o.due_at)} overdue={Boolean(o.due_at && new Date(o.due_at) < new Date())}
        priorityLegal={o.priority === "legal"} unbudgeted={j?.budget_mode === "unbudgeted"}
        beforeSuspend={(j?.status_before_suspend ?? null) as Status | null} closed={CLOSED.includes(status)} hasAction={mine.length > 0} />
    </div>
  );
}
