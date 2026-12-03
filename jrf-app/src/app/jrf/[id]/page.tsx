import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import Uploader from "@/components/Uploader";
import StatusPanel from "@/components/StatusPanel";
import StickyHeader, { type Metrics } from "@/components/StickyHeader";
import ActionPanel from "@/components/ActionPanel";
import Section from "@/components/Section";
import SectionNav from "@/components/SectionNav";
import { StageList, StageEvents, StageForm, type StageEvent } from "./Lifecycle";
import { stageNote } from "@/lib/lifecycle";
import { PURPOSE, supersededBy } from "@/lib/delivery";
import HandoverPackages, { loadPackages } from "@/components/HandoverPackages";
import { decideHandover } from "@/app/delivery/actions";
import JrfForm, { type JrfFields, type BudgetCode } from "./JrfForm";
import Controls, { type Baseline, type Report } from "./Controls";
import { saveProjectIdentity, saveRequest } from "./formActions";
import { date, dayTime, isOverdue, qar } from "@/lib/format";
import { ACTIONS, CLOSED, EMO_ACTIONS, EVENT_LABEL, HOLDER_LABEL, PRIORITY_LABEL, STATUS_LABEL, type Holder, type Status } from "@/lib/workflow";

const FUNDING: Record<string, string> = { supplementary_budget: "Supplementary budget", reallocation: "Reallocation" };
type Person = { full_name: string; email: string } | null;
const who = (p: Person) => p?.full_name || p?.email || "";
type BudgetCheck = { approved: number; committed: number; claimed_by_others: number; remaining: number; requested: number | null; within: boolean };

function BudgetCheckView({ bc }: { bc: BudgetCheck }) {
  return (
    <span>
      <span className={bc.within ? "budget-ok" : "budget-over"}>{bc.within ? "✓ Within budget" : `✗ Over budget by ${qar(Number(bc.requested ?? 0) - Number(bc.remaining))}`}</span>
      <br />Approved {qar(bc.approved)}
      {Number(bc.committed) > 0 && <>, committed {qar(bc.committed)}</>}
      , claimed by other open requests {qar(bc.claimed_by_others)}
      , remaining before this request {qar(bc.remaining)}
      , remaining after {qar(Number(bc.remaining) - Number(bc.requested ?? 0))}
    </span>
  );
}

export default async function JrfPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string; draft?: string; act?: string; open?: string }>;
}) {
  const { id } = await params;
  const { error, ok, draft, act, open } = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  const { data: o } = await supabase.from("jrf_overview").select("*").eq("id", id).maybeSingle();
  if (!o) notFound();
  const [{ data: j }, { data: events }, { data: cos }, { data: roles }, { data: holderCheck }, { data: metricsRows, error: metricsError }, { data: baselines }, { data: reports }, { data: stageEvents }, { data: headOf }, { data: workspace }] = await Promise.all([
    supabase.from("jrfs").select("*, originator:profiles!jrfs_originator_id_fkey(full_name, email), signer:profiles!jrfs_head_signed_by_fkey(full_name, email), budget_code:budget_codes(code, description, gl_account)").eq("id", id).single(),
    supabase.from("jrf_events").select("id, action, from_status, to_status, comment, created_at, actor:profiles!jrf_events_actor_id_fkey(full_name, email), behalf:profiles!jrf_events_on_behalf_of_fkey(full_name, email)").eq("jrf_id", id).order("id"),
    supabase.from("change_orders").select("co_no, description, status, determined_amount, determined_days").eq("jrf_id", id).order("created_at"),
    supabase.from("user_roles").select("role").eq("user_id", user.id),
    supabase.rpc("i_hold", { p_jrf: id }),
    supabase.rpc("project_metrics", { p_jrf: id }),
    supabase.from("project_baselines").select("id, version, bac, baseline_start, baseline_finish, reason, entered_by, entered_at, approved_at, enterer:profiles!project_baselines_entered_by_fkey(full_name, email), approver:profiles!project_baselines_approved_by_fkey(full_name, email)").eq("jrf_id", id).order("version", { ascending: false }),
    supabase.from("progress_reports").select("id, baseline_id, status_date, pv, ev, ac, etc_bottom_up, forecast_finish, evidence, entered_at, enterer:profiles!progress_reports_entered_by_fkey(full_name, email)").eq("jrf_id", id).order("status_date", { ascending: false }).order("entered_at", { ascending: false }),
    supabase.from("lifecycle_events").select("id, stage, kind, occurred_on, owner, reason, disposition, evidence, created_at, actor:profiles!lifecycle_events_actor_id_fkey(full_name, email)").eq("jrf_id", id).order("stage").order("created_at"),
    supabase.rpc("is_head_of", { uid: user.id, dept: o.department_id }),
    supabase.from("delivery_projects").select("jrf_id").eq("jrf_id", id).maybeSingle(),
  ]);
  const { data: files, error: filesError } = await supabase.from("jrf_attachments")
    .select("id, path, file_name, size_bytes, status_at_upload, uploaded_at, uploader:profiles!jrf_attachments_uploaded_by_fkey(full_name, email)")
    .eq("jrf_id", id).order("uploaded_at");
  // Short-lived download links; the bucket is private.
  const signed = files?.length
    ? (await supabase.storage.from("jrf-files").createSignedUrls(files.map((f) => f.path), 600)).data ?? []
    : [];
  const linkFor = (path: string) => signed.find((s) => s.path === path)?.signedUrl;
  // Project documents formally issued to the shared JRF. Working revisions, reviews and team-only issues never appear here.
  const pkgs = workspace ? await loadPackages(id) : [];
  const { data: shared } = await supabase.from("delivery_doc_issues")
    .select("id, revision_id, document_id, purpose, transmittal_ref, issued_at, revision:delivery_doc_revisions(id, rev, path, file_name, submitted_at), document:delivery_documents(doc_no, title)")
    .eq("jrf_id", id).eq("visibility", "shared_jrf").order("issued_at", { ascending: false });
  type SharedRev = { id: string; rev: string; path: string; file_name: string; submitted_at: string };
  const sharedList = (shared ?? []).map((i) => ({ ...i, rev: i.revision as unknown as SharedRev, doc: i.document as unknown as { doc_no: string; title: string } }));
  const sharedRevs = new Map(sharedList.map((i) => [i.revision_id, i.rev]));
  const sharedSuperseded = supersededBy(sharedList, sharedRevs);
  const sharedSigned = sharedList.length
    ? (await supabase.storage.from("delivery-docs").createSignedUrls([...new Set(sharedList.map((i) => i.rev.path))], 600)).data ?? []
    : [];

  const status = o.status as Status;
  const closed = CLOSED.includes(status);
  const iHold = holderCheck === true;
  const has = (r: string) => Boolean(roles?.some((x) => x.role === r));
  const toLegal = o.priority === "legal" && (status === "head_preparing" || status === "returned_to_head");
  const holderAll = (iHold ? ACTIONS[status] ?? [] : []).map((a) =>
    toLegal && (a.key === "submit" || a.key === "resubmit")
      ? { ...a, label: a.label.replace(/to EMO$/, "to Legal for verification"), to: "Legal, to verify the legal obligation, then EMO" }
      : a);
  const emo = has("emo") ? EMO_ACTIONS(status) : [];
  const originator = j?.originator as unknown as Person;
  const signer = j?.signer as unknown as Person;
  const bcode = j?.budget_code as unknown as { code: string; description: string; gl_account: string } | null;
  const headEditing = iHold && (status === "head_preparing" || status === "returned_to_head");
  const haiNaming = iHold && status === "hai_review";
  const originatorEditing = iHold && (status === "draft" || status === "returned_to_originator");
  const { data: codes } = headEditing
    ? await supabase.from("budget_codes").select("id, code, description, approved_amount, committed_amount, expense").eq("department_id", o.department_id).order("code")
    : { data: [] as BudgetCode[] };
  const formStarted = Boolean(j?.scope_of_work || j?.budget_mode);
  const { data: bc } = j?.budget_mode === "budgeted" && j?.budget_code_id
    ? await supabase.rpc("budget_check", { p_jrf: id }).maybeSingle<BudgetCheck>()
    : { data: null };
  const m = (Array.isArray(metricsRows) ? metricsRows[0] : null) as Metrics | null;
  const isHai = has("hai");

  const holderName = o.holder ? HOLDER_LABEL[o.holder as Exclude<Holder, null>] : "";
  const waitingText = o.holder ? `${holderName}${o.waiting_for ? `: ${o.waiting_for}` : status === "draft" ? ": submit the request to the department head" : ""}` : "Nobody (closed)";
  const overdue = !closed && isOverdue(o.due_at);
  const lastEvent = events?.length ? events[events.length - 1] : null;
  const financeReturned = status === "emo_review" && lastEvent?.from_status === "finance_review";
  const stage = o.current_riba_stage as number | null;
  const sEvents = (stageEvents ?? []) as unknown as StageEvent[];
  const s7 = sEvents.filter((e) => e.stage === 7).at(-1);
  const s8 = sEvents.find((e) => e.stage === 8 && e.kind === "completed") ?? sEvents.filter((e) => e.stage === 8).at(-1);
  const note = stageNote(stage, status, financeReturned, s8?.kind ?? null);
  const isHead = headOf === true;
  // With a Project Delivery workspace, handover goes through the issue-controlled package instead of the plain actions.
  const mine = workspace ? holderAll.filter((a) => !(status === "active" && a.key === "handover") && !(status === "handover_review" && ["accept", "return"].includes(a.key))) : holderAll;
  const pendingPkg = workspace && status === "handover_review" ? pkgs.find((p) => !p.decision) : undefined;
  const decidePkg = iHold && pendingPkg ? pendingPkg : undefined;
  const hasAction = mine.length > 0 || emo.length > 0 || Boolean(decidePkg);
  const actionOpen = Boolean(act) || open === "action";
  const openId = actionOpen ? "action" : open;
  const errIn = (sec: string) => (error && openId === sec ? <p className="error" role="alert">{error}</p> : null);
  const errElsewhere = error && !["action", "request", "form", "identity", "controls", "lifecycle", "operation", "endoflife"].includes(openId ?? "");
  const canRecordDelivery = isHai && ["active", "emo_decision"].includes(status);
  const canRecordOwner = (isHai || isHead) && status === "completed";
  const missing = [3, 4, 5].filter((n) => !sEvents.some((e) => e.stage === n && (e.kind === "completed" || e.kind === "skipped")));
  const ownerOwner = o.department_name ? `${o.department_name} department` : "";
  const openCos = (cos ?? []).filter((c) => !["emo_approved", "emo_rejected", "withdrawn"].includes(c.status)).length;
  const lastAt = lastEvent?.created_at ?? null;
  const reportCount = (reports ?? []).length;
  const ctrlStatus = !m ? "" : m.baseline_version != null
    ? `Baseline v${m.baseline_version} approved · ${reportCount ? `Last report ${date((reports ?? [])[0]?.status_date)}` : "Awaiting progress report"}`
    : m.pending_version ? "Awaiting EMO baseline approval" : "Awaiting approved baseline";
  const jrfStatus = headEditing ? "Your input needed" : j?.head_signed_at ? `Signed · ${status === "emo_review" ? "Awaiting EMO" : STATUS_LABEL[status]}` : formStarted ? "Being prepared" : "Not started";

  return (
    <>
      <p className="crumbs"><Link href="/">My work</Link> / {o.jrf_no}</p>
      <StickyHeader jrfNo={o.jrf_no} projectCode={o.project_code} title={o.project_name ?? o.title} statusLabel={STATUS_LABEL[status]}
        stage={stage} stageNote={note} waitingFor={holderName || "nobody"} dueAt={o.due_at} overdue={overdue} closed={closed}
        hasAction={hasAction} returned={status === "returned_to_originator" || status === "returned_to_head" || financeReturned}
        suspended={status === "suspended"} closedCovered={status === "closed_covered"} m={m} metricsError={Boolean(metricsError)} eta={o.eta} etaManual={Boolean(o.eta_is_manual)} />
      <SectionNav openId={openId} />
      <div className="jrf-layout">
        <div className="jrf-main">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h1 style={{ margin: 0 }}>{o.project_name ?? o.title}</h1>
            {workspace && <Link className="btn" href={`/delivery/${id}`}>Open Project Delivery</Link>}
          </div>
          {errElsewhere && <p className="card error" role="alert">{error}</p>}
          {ok && <p className="card" role="status">{ok}</p>}
          <section className="card kv">
            <span className="muted">Waiting for</span><span>{waitingText}</span>
            <span className="muted">Respond by</span><span className={overdue ? "overdue" : ""}>{closed ? "" : `${overdue ? "Overdue: " : ""}${dayTime(o.due_at)}`}</span>
            <span className="muted">Priority</span><span><span className={`pill prio-${o.priority}`}>{PRIORITY_LABEL[o.priority as keyof typeof PRIORITY_LABEL]}</span> {j?.priority_reason}</span>
            <span className="muted">Department</span><span>{o.department_name}</span>
            <span className="muted">Originator</span><span>{who(originator)}</span>
            <span className="muted">Estimated finish</span><span className={o.eta_is_manual ? "manual" : ""}>{date(o.eta) || "Not planned yet"}{o.eta_is_manual ? " (set by HAI)" : ""}</span>
            <span className="muted">Last update</span><span>{dayTime(o.updated_at)}</span>
          </section>

          {hasAction && (
            <Section id="action" title="Your action" status={`Action required · ${STATUS_LABEL[status]}`} open={actionOpen || hasAction}>
              {errIn("action")}
              {mine.length > 0 && <ActionPanel id={id} actions={mine} scope="holder" draft={act && mine.some((a) => a.key === act) ? draft : undefined} lastAction={act} />}
              {decidePkg && (
                <div className="form">
                  <p style={{ margin: 0 }}>Check handover package revision {decidePkg.revision} against the signed scope of work, then accept or return this exact revision.</p>
                  <HandoverPackages pkgs={[decidePkg]} />
                  <form action={decideHandover} className="form">
                    <input type="hidden" name="id" value={id} /><input type="hidden" name="package" value={decidePkg.id} />
                    <fieldset className="row" style={{ border: 0, padding: 0, gap: 16 }}>
                      <legend className="muted">Decision on package revision {decidePkg.revision}</legend>
                      <label className="row" style={{ gap: 6 }}><input type="radio" name="decision" value="accepted" required style={{ width: "auto" }} /> Scope complied: accept. This completes the request.</label>
                      <label className="row" style={{ gap: 6 }}><input type="radio" name="decision" value="returned" style={{ width: "auto" }} /> Not complied: return to HAI</label>
                    </fieldset>
                    <label>Comment (required to return)<textarea name="note" rows={2} maxLength={4000} /></label>
                    <div><button type="submit">Confirm decision</button></div>
                  </form>
                </div>
              )}
              {workspace && status === "active" && iHold && <p className="muted" style={{ margin: 0 }}>Handover to the department head is submitted as a handover package from <Link href={`/delivery/${id}?open=gates#gates`}>Project Delivery</Link>.</p>}
              {emo.length > 0 && <div style={{ marginTop: mine.length ? 18 : 0 }}><h3>EMO powers</h3>
                <p className="muted" style={{ marginTop: 0 }}>Only EMO can suspend or cancel. A reason is required.</p>
                <ActionPanel id={id} actions={emo} scope="emo" draft={act && emo.some((a) => a.key === act) ? draft : undefined} lastAction={act} /></div>}
            </Section>
          )}

          <Section id="request" title="Request" status={`${status === "draft" ? "Draft" : "Raised"} · ${PRIORITY_LABEL[o.priority as keyof typeof PRIORITY_LABEL]}`} open={openId === "request" || originatorEditing}>
            {errIn("request")}
            {originatorEditing ? (
              <form className="form" action={saveRequest}>
                <input type="hidden" name="id" value={id} />
                <label>Title <span className="muted">(up to 120 characters)</span><input name="title" required maxLength={120} defaultValue={j?.title ?? ""} /></label>
                <label>What is needed and why <span className="muted">(up to 500 characters)</span>
                  <textarea name="description" required maxLength={500} rows={7} defaultValue={j?.description ?? ""} /></label>
                <div><button type="submit">Save changes</button> <span className="muted">Save first, then submit from Your action.</span></div>
              </form>
            ) : <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{j?.description}</p>}
          </Section>

          {(headEditing || formStarted) && (
            <Section id="form" title="Job Request Form" status={jrfStatus} open={openId === "form" || headEditing}>
              {errIn("form")}
              {headEditing ? <>
                <p className="muted" style={{ margin: 0 }}>You are the department head for this request. Complete the form, save it, then sign and submit it{o.priority === "legal" ? " to Legal, who verify the legal obligation before EMO" : " to EMO"}. Fields marked * are required to sign.</p>
                {bc && <p><strong>Budget check (as saved): </strong><BudgetCheckView bc={bc} /></p>}
                <JrfForm id={id} j={j as unknown as JrfFields} codes={(codes ?? []) as BudgetCode[]} />
              </> : (
                <div className="kv">
                  <span className="muted">Scope of work</span><span style={{ whiteSpace: "pre-wrap" }}>{j?.scope_of_work}</span>
                  {j?.requirements && <><span className="muted">Requirements</span><span style={{ whiteSpace: "pre-wrap" }}>{j.requirements}</span></>}
                  <span className="muted">Target completion</span><span>{date(j?.target_completion ?? null)}{j?.target_fixed ? " (fixed date)" : ""}{j?.schedule_notes ? `. ${j.schedule_notes}` : ""}</span>
                  <span className="muted">Justification</span><span style={{ whiteSpace: "pre-wrap" }}>{j?.benefit_justification}</span>
                  <span className="muted">Budget</span><span>{j?.budget_mode === "budgeted" ? `Budgeted, ${bcode?.code ?? ""} ${bcode?.description ?? ""}${bcode?.gl_account ? `, GL ${bcode.gl_account}` : ""}` : j?.budget_mode === "unbudgeted" ? "Unbudgeted (needs Finance approval)" : ""}{j?.expense ? `, ${String(j.expense).toUpperCase()}` : ""}</span>
                  {j?.budget_mode === "budgeted" && <><span className="muted">Amount requested</span><span>{qar(j.budget_amount)}</span></>}
                  {bc && <><span className="muted">Budget check</span><BudgetCheckView bc={bc} /></>}
                  {j?.budget_mode === "unbudgeted" && <>
                    <span className="muted">Estimated cost</span><span>{qar(j.estimated_cost)}{j.funding ? `, funded by ${FUNDING[j.funding]}` : ""}</span>
                    {j.non_revenue ? <>
                      <span className="muted">Compliance / risk</span><span style={{ whiteSpace: "pre-wrap" }}>{j.compliance_justification}</span>
                      <span className="muted">Life-cycle cost</span><span>{qar(j.life_cycle_cost)}</span>
                    </> : <>
                      <span className="muted">Business case</span><span>NPV {qar(j.npv)} at {j.discount_rate}%, IRR {j.irr_pct}%, payback {j.payback_years} years, ROI {j.roi_pct}%</span>
                    </>}
                  </>}
                  {j?.head_signed_at && <><span className="muted">Signed by</span><span>{who(signer)}, {dayTime(j.head_signed_at)}. The signed version is frozen in the history.</span></>}
                </div>
              )}
            </Section>
          )}

          {(haiNaming || o.project_code) && (
            <Section id="identity" title="Project identity" status={o.project_code ? "Code assigned" : "Code needed"} open={openId === "identity" || (haiNaming && !o.project_code)}>
              {errIn("identity")}
              {haiNaming ? <>
                <p className="muted" style={{ margin: 0 }}>Give the project a code and a name before accepting it. Code: 2 to 20 letters, digits or hyphens, e.g. A200.</p>
                <form className="form" action={saveProjectIdentity}>
                  <input type="hidden" name="id" value={id} />
                  <div className="grid2">
                    <label>Project code<input name="project_code" defaultValue={j?.project_code ?? ""} required maxLength={20} pattern="[A-Za-z0-9][A-Za-z0-9\-]{1,19}" /></label>
                    <label>Project name<input name="project_name" defaultValue={j?.project_name ?? ""} required maxLength={160} /></label>
                  </div>
                  <div><button type="submit" className="back">Save code and name</button></div>
                </form>
              </> : <div className="kv"><span className="muted">Project code</span><span>{o.project_code}</span><span className="muted">Project name</span><span>{o.project_name}</span></div>}
            </Section>
          )}

          {m?.can_see && ["hai_review", "active", "emo_decision", "handover_review", "completed", "suspended"].includes(status) && (
            <Section id="controls" title="Project controls" status={ctrlStatus} open={openId === "controls"}>
              {errIn("controls")}
              <Controls id={id} baselines={(baselines ?? []) as unknown as Baseline[]} reports={(reports ?? []) as unknown as Report[]}
                canEnter={isHai && ["hai_review", "active", "emo_decision"].includes(status)}
                canEnterReport={!workspace && isHai && ["active", "emo_decision", "handover_review"].includes(status) && (baselines ?? []).some((b) => b.approved_at)}
                canApprove={has("emo")} me={user.id} />
              {workspace && <p className="muted" style={{ margin: 0 }}>Progress reports on this request are published by the HAI project lead from Project Delivery. The header shows only published reports.</p>}
            </Section>
          )}

          <Section id="lifecycle" title="RIBA and handover" status={stage != null ? `Stage ${stage}${note ? ` · ${note}` : ""}` : ""} open={openId === "lifecycle"}>
            {errIn("lifecycle")}
            <StageList current={stage} events={sEvents} />
            {status === "active" && missing.length > 0 && <p className="muted" style={{ margin: 0 }}>Before handover, HAI marks stage {missing.join(", ")} as completed, or skipped with a reason. Entered alone is not enough.</p>}
            {status === "handover_review" && <p style={{ margin: 0 }}>The department head checks the handover against the signed scope. The request is completed only when the head accepts. If returned, it stays open at Stage 6.</p>}
            {pkgs.length > 0 && <><h3 style={{ marginBottom: 0 }}>Handover package</h3><HandoverPackages pkgs={pkgs} /></>}
            <StageEvents events={sEvents.filter((e) => e.stage <= 6)} />
            {canRecordDelivery && (
              <details><summary>Record a delivery stage (3 to 5)</summary>
                <StageForm id={id} stages={[3, 4, 5]} section="lifecycle" kinds={["entered", "completed", "skipped"]} defaultOwner="HAI" />
              </details>
            )}
          </Section>

          {status === "completed" && <>
            <Section id="operation" title="Owner operation" status={s7 ? `Stage 7 · ${s7.kind === "skipped" ? "Skipped, exception recorded" : s7.kind === "completed" ? "Owner use ended" : "In use by owner"}` : "Stage 7 · Not recorded"} open={openId === "operation"}>
              {errIn("operation")}
              <p className="muted" style={{ margin: 0 }}>The request stays completed. Record when the owner took the asset into use.</p>
              <StageEvents events={sEvents.filter((e) => e.stage === 7)} />
              {canRecordOwner && <StageForm id={id} stages={[7]} section="operation" kinds={["entered", "completed", "skipped"]} defaultOwner={ownerOwner} />}
            </Section>
            <Section id="endoflife" title="End of life" status={s8 ? `Stage 8 · ${s8.kind === "completed" ? "Disposal completed" : "Disposal initiated"}` : "Stage 8 · Pending"} open={openId === "endoflife"}>
              {errIn("endoflife")}
              <p className="muted" style={{ margin: 0 }}>Disposal or retirement, with owner, date, disposition and evidence. HAI extension to the RIBA stages.</p>
              <StageEvents events={sEvents.filter((e) => e.stage === 8)} />
              {canRecordOwner && (s7
                ? s8?.kind !== "completed" && <StageForm id={id} stages={[8]} section="endoflife" kinds={s8 ? ["completed"] : ["entered", "completed"]} defaultOwner={ownerOwner} endOfLife />
                : <p className="muted" style={{ margin: 0 }}>Record Stage 7 owner use first, or skip it with a documented reason.</p>)}
            </Section>
          </>}

          {Boolean(cos?.length) && (
            <Section id="changes" title="Change orders" status={`${openCos} open · ${cos!.length} total`} open={openId === "changes"}>
              <div className="scroll"><table>
                <thead><tr><th>No</th><th>Description</th><th>Status</th><th>Determined</th></tr></thead>
                <tbody>{cos!.map((c) => (<tr key={c.co_no}><td>{c.co_no}</td><td>{c.description}</td><td>{c.status.replaceAll("_", " ")}</td>
                  <td>{c.determined_amount != null ? qar(c.determined_amount) : ""}{c.determined_days != null ? `, ${c.determined_days} days` : ""}</td></tr>))}</tbody>
              </table></div>
            </Section>
          )}

          <Section id="documents" title="Documents" status={filesError ? "Could not load" : [files?.length ? `${files.length} file${files.length > 1 ? "s" : ""}` : "", sharedList.length ? `${sharedList.length} issued by HAI` : ""].filter(Boolean).join(" · ") || "None yet"} open={openId === "documents"}>
            {filesError ? <p className="error">Documents could not be loaded. Refresh the page.</p> : !files?.length ? <p className="muted">No documents attached to the request yet.</p> : (
              <div className="scroll"><table>
                <thead><tr><th>File</th><th>Added by</th><th>At step</th><th>Date</th></tr></thead>
                <tbody>{files.map((f) => {
                  const href = linkFor(f.path);
                  return (<tr key={f.id}>
                    <td>{href ? <a href={href} target="_blank" rel="noreferrer">{f.file_name}</a> : <>{f.file_name} <span className="muted">(download unavailable, refresh)</span></>} <span className="muted">({Math.max(1, Math.round(Number(f.size_bytes) / 1024))} KB)</span></td>
                    <td>{who(f.uploader as unknown as Person)}</td>
                    <td>{f.status_at_upload ? STATUS_LABEL[f.status_at_upload as Status] : ""}</td>
                    <td>{dayTime(f.uploaded_at)}</td></tr>);
                })}</tbody></table></div>
            )}
            {!closed && <div><Uploader jrfId={id} /></div>}
            <p className="muted" style={{ margin: 0 }}>Documents cannot be deleted once added. To replace one, upload the new version with a clear name, e.g. "rev B".</p>
            {sharedList.length > 0 && <>
              <h3 style={{ marginBottom: 0 }}>Issued by HAI Project Delivery</h3>
              <div className="scroll"><table>
                <thead><tr><th>Document</th><th>Rev</th><th>Purpose</th><th>Transmittal</th><th>Issued</th></tr></thead>
                <tbody>{sharedList.map((i) => {
                  const href = sharedSigned.find((x) => x.path === i.rev.path)?.signedUrl;
                  const sup = sharedSuperseded.get(i.id);
                  return (<tr key={i.id} className={sup ? "muted" : undefined}>
                    <td>{href ? <a href={href} target="_blank" rel="noreferrer">{i.doc.doc_no}</a> : i.doc.doc_no}<div className="muted">{i.doc.title}</div></td>
                    <td>{i.rev.rev}{sup && <div className="muted">Superseded by Rev {sup}</div>}</td>
                    <td>{PURPOSE[i.purpose]}</td><td>{i.transmittal_ref}</td><td>{dayTime(i.issued_at)}</td></tr>);
                })}</tbody></table></div>
            </>}
          </Section>

          <Section id="history" title="History" status={lastAt ? `Last action ${dayTime(lastAt)}` : "Not submitted yet"} open={openId === "history"}>
            <ol className="timeline">{events?.map((e) => {
              const actor = e.actor as unknown as Person;
              const behalf = e.behalf as unknown as Person;
              return (
                <li key={e.id}><strong>{who(actor) || "System correction"}</strong>{behalf && <span className="muted"> for {who(behalf)}</span>} <span className="muted">{dayTime(e.created_at)}</span>
                  <div>{EVENT_LABEL[e.action] ?? e.action.replaceAll("_", " ")}{e.to_status && e.to_status !== e.from_status ? `: ${STATUS_LABEL[e.to_status as Status]}` : ""}</div>
                  {e.comment && <div className="muted" style={{ whiteSpace: "pre-wrap" }}>{e.comment}</div>}
                </li>);
            })}</ol>
            {!events?.length && <p className="muted">Not submitted yet.</p>}
          </Section>
        </div>
        <StatusPanel jrfNo={o.jrf_no} status={status} statusLabel={STATUS_LABEL[status]} waitingFor={waitingText}
          respondBy={closed ? "" : dayTime(o.due_at)} overdue={overdue}
          priorityLegal={o.priority === "legal"} unbudgeted={j?.budget_mode === "unbudgeted"}
          beforeSuspend={(j?.status_before_suspend ?? null) as Status | null} closed={closed} hasAction={false}
          events={(events ?? []).map((e) => ({ action: e.action, from_status: e.from_status, to_status: e.to_status }))}
          stage7={Boolean(s7)} stage8={s8?.kind ?? null} />
      </div>
    </>
  );
}
