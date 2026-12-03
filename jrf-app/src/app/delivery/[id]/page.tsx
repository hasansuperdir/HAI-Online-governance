import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import StickyHeader, { type Metrics } from "@/components/StickyHeader";
import Section from "@/components/Section";
import SectionNav from "@/components/SectionNav";
import { CLOSED, HOLDER_LABEL, STATUS_LABEL, type Holder, type Status } from "@/lib/workflow";
import { stageName, stageNote } from "@/lib/lifecycle";
import { DELIVERY_ROLE, DELIVERY_ROLES, GATE_STAGES, ITEM_KIND, LOG_LABEL, PURPOSE, REVIEW_STATE, VISIBILITY } from "@/lib/delivery";
import HandoverPackages, { loadPackages } from "@/components/HandoverPackages";
import { date, dayTime, isOverdue, qar, ratio } from "@/lib/format";
import { clockSummary, loadClocks } from "@/lib/contracts";
import { CONTRACT_STATUS } from "@/lib/delivery";
import { addGateItem, addMember, addMilestone, closeItem, moveMilestone, prepareUpdate, raiseItem, recordEvidence, recordStageFromWorkspace, registerDocument, createContract, removeMember, setLead, submitHandover } from "../actions";

type Person = { full_name: string; email: string } | null;
const who = (p: Person) => p?.full_name || p?.email || "";

export default async function DeliveryWorkspace({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ open?: string; error?: string; ok?: string }>;
}) {
  const { id } = await params;
  const { open, error, ok } = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  // Row security returns the workspace only to module administrators and project members.
  const { data: ws } = await supabase.from("delivery_projects")
    .select("jrf_id, lead_id, opened_at, lead:profiles!delivery_projects_lead_id_fkey(full_name, email), opener:profiles!delivery_projects_opened_by_fkey(full_name, email)")
    .eq("jrf_id", id).maybeSingle();
  if (!ws) notFound();

  const [{ data: o }, { data: members }, { data: log }, { data: metricsRows, error: metricsError }, { data: canManage }, { data: hai }, { data: docs, error: docsError }, { data: canEdit }, { data: canApprove }, { data: milestones }, { data: updates }, { data: items }, { data: gateItems }, { data: stageEvents }, { data: blockers }, { data: issues }, pkgs] = await Promise.all([
    supabase.from("jrf_overview").select("*").eq("id", id).single(),
    supabase.from("delivery_members").select("user_id, role, discipline, added_at, person:profiles!delivery_members_user_id_fkey(full_name, email)").eq("jrf_id", id).order("added_at"),
    supabase.from("delivery_log").select("id, action, detail, created_at, actor:profiles!delivery_log_actor_id_fkey(full_name, email)").eq("jrf_id", id).order("id", { ascending: false }).limit(200),
    supabase.rpc("project_metrics", { p_jrf: id }),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "manage" }),
    supabase.from("user_roles").select("user_id, person:profiles!user_roles_user_id_fkey(full_name, email, is_active)").eq("role", "hai"),
    supabase.from("delivery_doc_status").select("*").eq("jrf_id", id).order("doc_no"),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "edit" }),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "approve" }),
    supabase.from("delivery_milestones").select("id, name, baseline_date, forecast_date, actual_date").eq("jrf_id", id).order("baseline_date"),
    supabase.from("delivery_updates").select("id, status_date, pv, ev, ac, etc_bottom_up, forecast_finish, prepared_at, published_at, preparer:profiles!delivery_updates_prepared_by_fkey(full_name, email), publisher:profiles!delivery_updates_published_by_fkey(full_name, email)").eq("jrf_id", id).order("prepared_at", { ascending: false }),
    supabase.from("delivery_items").select("id, ref, kind, title, detail, owner_id, due_date, likelihood, impact, scope_change, days_impact, cost_impact, change_order, status, closure_note, closed_at, created_at").eq("jrf_id", id).order("status", { ascending: false }).order("ref"),
    supabase.from("delivery_gate_items").select("id, stage, item, required, evidence_issue_id, evidence_note, met_at, meter:profiles!delivery_gate_items_met_by_fkey(full_name, email)").eq("jrf_id", id).order("stage").order("created_at"),
    supabase.from("lifecycle_events").select("stage, kind, occurred_on, owner, reason, disposition, evidence, created_at").eq("jrf_id", id).order("created_at"),
    supabase.rpc("delivery_handover_blockers", { p_jrf: id }),
    supabase.from("delivery_doc_issues").select("id, document_id, revision_id, purpose, visibility, transmittal_ref, issued_at").eq("jrf_id", id).order("issued_at", { ascending: false }),
    loadPackages(id),
  ]);
  if (!o) notFound();
  const { data: contracts } = await supabase.from("delivery_contracts").select("id, name, status, contract_sum, edition").eq("jrf_id", id).order("created_at");
  const { clocks } = await loadClocks(supabase, (contracts ?? []).map((c) => c.id));
  const cSum = clockSummary(clocks);
  const cActive = (contracts ?? []).some((c) => c.status === "active");
  const cNext = cSum.next ? `Next ${cSum.next.lead.firm ? "contract deadline" : "candidate deadline"} ${dayTime(cSum.next.lead.due_at)} (${cSum.next.lead.clause})` : "No open contract clocks";
  const contractStatus = !(contracts ?? []).length ? "No contract profile"
    : [cActive ? "Active" : "Draft, not active", cSum.next ? `next ${date(new Date(cSum.next.lead.due_at).toLocaleDateString("en-CA", { timeZone: "Asia/Qatar" }))}` : "", cSum.overdue ? `${cSum.overdue} overdue` : ""].filter(Boolean).join(" · ");
  const status = o.status as Status;
  const closed = CLOSED.includes(status);
  const stage = o.current_riba_stage as number | null;
  const note = stageNote(stage, status);
  const m = (Array.isArray(metricsRows) ? metricsRows[0] : null) as Metrics | null;
  const holderName = o.holder ? HOLDER_LABEL[o.holder as Exclude<Holder, null>] : "";
  const overdue = !closed && isOverdue(o.due_at);
  const names = new Map<string, string>();
  (hai ?? []).forEach((h) => { const p = h.person as unknown as Person; names.set(h.user_id, who(p)); });
  (members ?? []).forEach((mm) => names.set(mm.user_id, who(mm.person as unknown as Person)));
  const activeHai = (hai ?? []).filter((h) => (h.person as unknown as { is_active: boolean } | null)?.is_active);
  const lastLog = log?.[0];
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Qatar" });
  const dayDiff = (a: string, b: string) => Math.round((new Date(a + "T00:00:00Z").getTime() - new Date(b + "T00:00:00Z").getTime()) / 86400000);
  const msList = milestones ?? [];
  const msOpen = msList.filter((x) => !x.actual_date);
  const worst = msOpen.reduce<number | null>((w, x) => (x.forecast_date ? Math.max(w ?? -Infinity, dayDiff(x.forecast_date, x.baseline_date)) : w), null);
  const msStatus = !msList.length ? "No milestones yet" : !msOpen.length ? "All milestones achieved"
    : worst == null ? `${msOpen.length} open` : worst > 0 ? `Forecast ${worst} day${worst === 1 ? "" : "s"} late` : "Forecast on or ahead of baseline";
  const costStatus = metricsError ? "Metrics unavailable" : !m?.baseline_version ? "Awaiting approved baseline"
    : !m.status_date ? "Awaiting progress report" : `Reported ${date(m.status_date)}${m.cpi != null ? ` · CPI ${ratio(m.cpi)}` : ""}`;
  const unpublished = (updates ?? []).filter((x) => !x.published_at);
  const itemList = items ?? [];
  const openItems = itemList.filter((x) => x.status === "open");
  const lateItems = openItems.filter((x) => x.due_date && x.due_date < today);
  const raidStatus = !itemList.length ? "None raised" : `${openItems.length} open${lateItems.length ? ` · ${lateItems.length} overdue` : ""}`;
  const gates = gateItems ?? [];
  const evs = stageEvents ?? [];
  const stageState = (n: number) => {
    const e = evs.filter((x) => x.stage === n);
    return e.find((x) => x.kind === "completed") ? "Completed" : e.find((x) => x.kind === "skipped") ? "Skipped" : e.length ? "Entered" : "Not started";
  };
  const requiredOpen = gates.filter((g) => g.required && !g.met_at).length;
  const block = (blockers ?? []) as string[];
  const docById = new Map((docs ?? []).map((x) => [x.id, x]));
  const issueLabel = (iid: string) => {
    const i = (issues ?? []).find((x) => x.id === iid);
    const d = i ? docById.get(i.document_id) : undefined;
    return i ? `${d?.doc_no ?? "Document"} · ${PURPOSE[i.purpose]} · ${i.transmittal_ref}` : "Issued document";
  };
  // Package candidates: current revision, issued to the shared JRF for handover or as record.
  const eligible = (issues ?? []).filter((i) => i.visibility === "shared_jrf" && ["handover", "record"].includes(i.purpose) && docById.get(i.document_id)?.revision_id === i.revision_id);
  const latestPkg = pkgs[0];
  const gateStatus = status === "completed" ? `Handed over${latestPkg ? `, package rev ${latestPkg.revision} accepted` : ""}`
    : status === "handover_review" ? `Package rev ${latestPkg?.revision ?? ""} with department head`
    : requiredOpen ? `${requiredOpen} required item${requiredOpen === 1 ? "" : "s"} outstanding`
    : block.length ? `${block.length} handover blocker${block.length === 1 ? "" : "s"}` : "Ready for handover";
  const memberIds = [...new Set((members ?? []).map((x) => x.user_id))];
  const docList = docs ?? [];
  const inReview = docList.filter((x) => x.review_state === "in_review").length;
  const docOverdue = docList.filter((x) => x.review_overdue).length;
  const docStatus = docsError ? "Could not load" : !docList.length ? "No documents yet"
    : [`${docList.length} document${docList.length === 1 ? "" : "s"}`, inReview ? `${inReview} in review` : "", docOverdue ? `${docOverdue} overdue` : ""].filter(Boolean).join(" · ");

  return (
    <>
      <p className="crumbs"><Link href="/delivery">Project Delivery</Link> / {o.jrf_no}</p>
      <StickyHeader jrfNo={o.jrf_no} projectCode={o.project_code} title={o.project_name ?? o.title} statusLabel={STATUS_LABEL[status]}
        stage={stage} stageNote={note} waitingFor={holderName || "nobody"} dueAt={o.due_at} overdue={overdue} closed={closed}
        hasAction={false} returned={false} suspended={status === "suspended"} m={m} metricsError={Boolean(metricsError)}
        eta={o.eta} etaManual={Boolean(o.eta_is_manual)}
        contract={(contracts ?? []).length ? { next: cNext, overdue: cSum.overdue } : null} />
      <SectionNav openId={open} />
      <div className="jrf-main" style={{ display: "grid", gap: 16 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h1 style={{ margin: 0 }}>{o.project_name ?? o.title}</h1>
          <Link className="btn back" href={`/jrf/${id}`}>Open shared JRF</Link>
        </div>
        {error && <p className="card error" role="alert">{error}</p>}
        {ok && <p className="card" role="status">{ok}</p>}

        <Section id="overview" title="Overview" status={stage != null ? stageName(stage) : ""} open={open === "overview" || !open}>
          <div className="kv">
            <span className="muted">Project</span><span>{o.jrf_no}{o.project_code ? ` · ${o.project_code}` : ""} · {o.project_name ?? o.title}</span>
            <span className="muted">Department</span><span>{o.department_name}</span>
            <span className="muted">Stage</span><span>{stage != null ? stageName(stage) : ""}{note ? ` · ${note}` : ""}</span>
            <span className="muted">Request status</span><span>{STATUS_LABEL[status]}</span>
            <span className="muted">HAI lead</span><span>{who(ws.lead as unknown as Person) || "Not assigned"}</span>
            <span className="muted">Next action</span><span>{closed ? "None" : <>{holderName}{o.waiting_for ? `: ${o.waiting_for}` : ""} <span className={overdue ? "overdue" : "muted"}>{overdue ? "Overdue: " : "by "}{dayTime(o.due_at)}</span></>}</span>
            <span className="muted">Forecast finish</span><span>{date(m?.forecast_finish ?? null) || date(o.eta) || "Not reported"}</span>
            <span className="muted">Workspace opened</span><span>{dayTime(ws.opened_at)}{ws.opener ? ` by ${who(ws.opener as unknown as Person)}` : ""}</span>
          </div>
          
        </Section>

        <Section id="programme" title="Programme and milestones" status={msStatus} open={open === "programme"}>
          {!msList.length ? <p className="muted" style={{ margin: 0 }}>No milestones yet. The project lead adds them from the approved programme.</p> : (
            <div className="scroll"><table>
              <thead><tr><th>Milestone</th><th>Baseline</th><th>Forecast</th><th>Actual</th><th>Variance</th>{canEdit && <th>Update</th>}</tr></thead>
              <tbody>{msList.map((x) => {
                const ref = x.actual_date ?? x.forecast_date;
                const v = ref ? dayDiff(ref, x.baseline_date) : null;
                return (
                  <tr key={x.id}>
                    <td>{x.name}</td><td>{date(x.baseline_date)}</td><td>{date(x.forecast_date) || <span className="muted">Not set</span>}</td>
                    <td>{date(x.actual_date) || <span className="muted">Open</span>}</td>
                    <td className={v != null && v > 0 ? "overdue" : undefined}>{v == null ? "" : v === 0 ? "On baseline" : v > 0 ? `${v} days late` : `${-v} days early`}</td>
                    {canEdit && <td>{!x.actual_date && (
                      <form action={moveMilestone} className="row" style={{ gap: 6, alignItems: "end" }}>
                        <input type="hidden" name="id" value={id} /><input type="hidden" name="milestone" value={x.id} />
                        <label>Forecast<input type="date" name="forecast_date" defaultValue={x.forecast_date ?? ""} /></label>
                        <label>Actual<input type="date" name="actual_date" max={today} /></label>
                        <button type="submit" className="back">Save</button>
                      </form>)}</td>}
                  </tr>);
              })}</tbody></table></div>
          )}
          {canApprove && (
            <form action={addMilestone} className="form">
              <input type="hidden" name="id" value={id} />
              <div className="grid2">
                <label>Milestone<input name="name" required maxLength={120} placeholder="e.g. Design freeze, Practical completion" /></label>
                <label>Baseline date<input type="date" name="baseline_date" required /></label>
                <label>Forecast date (optional)<input type="date" name="forecast_date" /></label>
              </div>
              <div><button type="submit">Add milestone</button></div>
            </form>
          )}
          <p className="muted" style={{ margin: 0 }}>A milestone keeps its baseline date. Forecasts and actuals are updated by the team and logged. Programme milestones stay inside HAI; the shared JRF shows the published forecast finish only.</p>
        </Section>

        <Section id="cost" title="Cost and progress" status={costStatus} open={open === "cost"}>
          <div className="kv">
            <span className="muted">Approved baseline</span><span>{m?.baseline_version ? <>v{m.baseline_version} · BAC {qar(m.bac)} · {date(m.baseline_start)} to {date(m.baseline_finish)}</> : "Awaiting approved baseline"}{m?.pending_version ? ` · v${m.pending_version} awaiting EMO approval` : ""}</span>
            <span className="muted">Published to JRF</span><span>{m?.status_date ? <>Status date {date(m.status_date)} · SPI {ratio(m.spi) ?? "n/a"} · CPI {ratio(m.cpi) ?? "n/a"} · EAC {m.eac != null ? qar(m.eac) : "n/a"}</> : "Awaiting progress report"}</span>
          </div>
          <p className="muted" style={{ margin: 0 }}>Baselines are proposed by HAI and approved by EMO on the <Link href={`/jrf/${id}?open=controls#controls`}>shared JRF</Link>. Progress is prepared here and reaches the shared JRF header only when the project lead publishes it.</p>
          {Boolean(updates?.length) && (
            <div className="scroll"><table>
              <thead><tr><th>Status date</th><th>PV / EV / AC</th><th>Forecast finish</th><th>Prepared</th><th>Published to JRF</th></tr></thead>
              <tbody>{updates!.map((x) => (
                <tr key={x.id}>
                  <td><Link href={`/delivery/${id}/publish/${x.id}`}>{date(x.status_date)}</Link></td>
                  <td>{qar(x.pv)} / {qar(x.ev)} / {qar(x.ac)}</td><td>{date(x.forecast_finish)}</td>
                  <td>{who(x.preparer as unknown as Person)}<div className="muted">{dayTime(x.prepared_at)}</div></td>
                  <td>{x.published_at ? <>{who(x.publisher as unknown as Person)}<div className="muted">{dayTime(x.published_at)}</div></>
                    : <Link href={`/delivery/${id}/publish/${x.id}`}>{canApprove ? "Preview and publish" : "Not published"}</Link>}</td>
                </tr>))}</tbody></table></div>
          )}
          {unpublished.length > 0 && !canApprove && <p className="muted" style={{ margin: 0 }}>{unpublished.length} update{unpublished.length === 1 ? "" : "s"} waiting for the project lead to publish.</p>}
          {canEdit && (
            <details><summary>Prepare a progress update</summary>
              <form action={prepareUpdate} className="form" style={{ marginTop: 10 }}>
                <input type="hidden" name="id" value={id} />
                <div className="grid2">
                  <label>Status date<input name="status_date" type="date" required defaultValue={today} max={today} /></label>
                  <label>PV, planned value to date (QAR)<input name="pv" inputMode="decimal" required /></label>
                  <label>EV, earned value to date (QAR)<input name="ev" inputMode="decimal" required /></label>
                  <label>AC, actual accrued cost to date (QAR)<input name="ac" inputMode="decimal" required /></label>
                  <label>ETC, HAI forecast cost to finish (QAR, optional)<input name="etc_bottom_up" inputMode="decimal" placeholder="Empty: EAC uses BAC / CPI" /></label>
                  <label>Forecast finish (programme)<input name="forecast_finish" type="date" /></label>
                </div>
                <label>Evidence<textarea name="evidence" required rows={2} maxLength={2000} placeholder="e.g. Programme update rev 4, IPC 03 certified, cost report Nov" /></label>
                <div><button type="submit">Save and preview</button></div>
              </form>
            </details>
          )}
        </Section>

        <Section id="documents" title="Document Control" status={docStatus} open={open === "documents"}>
          {docsError ? <p className="error">The document register could not be loaded. Refresh the page.</p>
            : !docList.length ? <p className="muted" style={{ margin: 0 }}>No documents registered yet.</p> : (
            <div className="scroll"><table>
              <thead><tr><th>Document</th><th>Discipline</th><th>Current rev</th><th>Review</th><th>Last issue</th></tr></thead>
              <tbody>{docList.map((x) => (
                <tr key={x.id}>
                  <td><Link href={`/delivery/${id}/documents/${x.id}`}>{x.doc_no}</Link><div className="muted">{x.title}</div></td>
                  <td>{x.discipline}{x.doc_type ? <div className="muted">{x.doc_type}</div> : null}</td>
                  <td>{x.rev ?? <span className="muted">None</span>}</td>
                  <td className={x.review_overdue ? "overdue" : undefined}>{REVIEW_STATE[x.review_state]}{x.review_overdue ? <div>Overdue since {date(x.review_due)}</div> : x.review_state === "in_review" && x.review_due ? <div className="muted">Due {date(x.review_due)}</div> : null}</td>
                  <td>{x.last_transmittal ? <>Rev {x.last_issued_rev} · {PURPOSE[x.last_purpose]}<div className="muted">{x.last_transmittal} · {VISIBILITY[x.last_visibility]}</div></> : <span className="muted">Not issued</span>}</td>
                </tr>))}</tbody></table></div>
          )}
          <p className="muted" style={{ margin: 0 }}>Files are kept in restricted project storage until the SharePoint connection is set up. Only issues marked Shared JRF appear on the shared request.</p>
          {canEdit && (
            <form action={registerDocument} className="form">
              <input type="hidden" name="id" value={id} />
              <div className="grid2">
                <label>Document number<input name="doc_no" required maxLength={60} placeholder="e.g. A201-MEP-DWG-001" /></label>
                <label>Title<input name="title" required maxLength={200} /></label>
                <label>Discipline (optional)<input name="discipline" maxLength={60} placeholder="e.g. MEP" /></label>
                <label>Type (optional)<input name="doc_type" maxLength={60} placeholder="e.g. Drawing, Specification, Report" /></label>
              </div>
              <div><button type="submit">Register document</button></div>
            </form>
          )}
        </Section>

        <Section id="raid" title="Actions, risks and issues" status={raidStatus} open={open === "raid"}>
          {!itemList.length ? <p className="muted" style={{ margin: 0 }}>Nothing raised yet.</p> : (
            <div className="scroll"><table>
              <thead><tr><th>Ref</th><th>Entry</th><th>Owner</th><th>Due</th><th>Effect</th><th>Status</th></tr></thead>
              <tbody>{itemList.map((x) => {
                const late = x.status === "open" && x.due_date && x.due_date < today;
                const effect = x.kind === "risk" && x.likelihood && x.impact ? `L${x.likelihood} × I${x.impact} = ${x.likelihood * x.impact}`
                  : x.kind === "change" ? [x.scope_change ? "Scope" : "", x.days_impact != null ? `${x.days_impact > 0 ? "+" : ""}${x.days_impact} days` : "", x.cost_impact != null ? qar(x.cost_impact) : "", x.change_order].filter(Boolean).join(" · ") : "";
                return (
                  <tr key={x.id} className={x.status === "closed" ? "muted" : undefined}>
                    <td>{x.ref}<div className="muted">{ITEM_KIND[x.kind]}</div></td>
                    <td>{x.title}{x.detail && <div className="muted" style={{ whiteSpace: "pre-wrap" }}>{x.detail}</div>}</td>
                    <td>{x.owner_id ? names.get(x.owner_id) : <span className="muted">Not assigned</span>}</td>
                    <td className={late ? "overdue" : undefined}>{date(x.due_date)}{late ? <div>Overdue</div> : null}</td>
                    <td>{effect}</td>
                    <td>{x.status === "closed" ? <>Closed {dayTime(x.closed_at)}<div>{x.closure_note}</div></> : canEdit ? (
                      <form action={closeItem} className="row" style={{ gap: 6, alignItems: "end" }}>
                        <input type="hidden" name="id" value={id} /><input type="hidden" name="item" value={x.id} />
                        <input name="closure_note" required maxLength={2000} placeholder="Closure note" aria-label={`Closure note for ${x.ref}`} />
                        <button type="submit" className="back">Close</button>
                      </form>) : "Open"}</td>
                  </tr>);
              })}</tbody></table></div>
          )}
          {canEdit && (
            <details><summary>Raise an action, risk, issue or change</summary>
              <form action={raiseItem} className="form" style={{ marginTop: 10 }}>
                <input type="hidden" name="id" value={id} />
                <div className="grid2">
                  <label>Type<select name="kind" required>{Object.entries(ITEM_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                  <label>Title<input name="title" required maxLength={200} /></label>
                  <label>Owner<select name="owner_id" defaultValue=""><option value="">Not assigned</option>{memberIds.map((uid) => <option key={uid} value={uid}>{names.get(uid)}</option>)}</select></label>
                  <label>Due date<input type="date" name="due_date" /></label>
                  <label>Risk likelihood 1 to 5<input name="likelihood" type="number" min={1} max={5} /></label>
                  <label>Risk impact 1 to 5<input name="impact" type="number" min={1} max={5} /></label>
                  <label>Change: programme effect (days)<input name="days_impact" type="number" /></label>
                  <label>Change: cost effect (QAR)<input name="cost_impact" inputMode="decimal" /></label>
                  <label>Change: change order reference<input name="change_order" maxLength={40} placeholder="e.g. CO-003" /></label>
                  <label className="row" style={{ alignItems: "center", gap: 8 }}><input type="checkbox" name="scope_change" style={{ width: "auto" }} /> Change affects scope</label>
                </div>
                <label>Detail<textarea name="detail" rows={2} maxLength={4000} /></label>
                <div><button type="submit">Add to register</button></div>
              </form>
            </details>
          )}
          <p className="muted" style={{ margin: 0 }}>Entries are never deleted; they are closed with a note. Changes record their effect on scope, programme and cost; the formal change order itself is approved on the shared JRF.</p>
        </Section>

        <Section id="contracts" title="Contracts" status={contractStatus} open={open === "contracts"}>
          {!(contracts ?? []).length ? <p className="muted" style={{ margin: 0 }}>No contract profile yet.</p> : (
            <ul style={{ margin: 0 }}>{(contracts ?? []).map((c) => (
              <li key={c.id}><Link href={`/delivery/${id}/contracts/${c.id}`}>{c.name}</Link> · {CONTRACT_STATUS[c.status]}{c.contract_sum != null ? ` · ${qar(c.contract_sum)}` : ""}{c.edition ? <div className="muted">{c.edition}</div> : null}</li>))}</ul>
          )}
          {(contracts ?? []).length > 0 && <p style={{ margin: 0 }} className={cSum.overdue ? "overdue" : undefined}>{cNext}{cSum.overdue ? ` · ${cSum.overdue} overdue` : ""}{!cActive && cSum.next ? <span className="muted"> (candidate dates for review, not firm)</span> : null}</p>}
          {canApprove && (
            <details>
              <summary>Add a contract profile</summary>
              <form action={createContract} className="form">
                <input type="hidden" name="id" value={id} />
                <p className="muted" style={{ margin: 0 }}>Each package gets its own profile. It starts as an inactive draft: no firm dates and no powers until verified against the executed agreement, award letter and approved appendix.</p>
                <div className="grid2">
                  <label>Package or contract name<input name="name" required maxLength={200} /></label>
                  <label>Form of contract<input name="edition" maxLength={200} placeholder="e.g. FIDIC Red Book 1999, Particular Conditions" /></label>
                  <label>Contract sum (QAR, optional)<input name="contract_sum" inputMode="decimal" /></label>
                </div>
                <label>Key terms<textarea name="basis" rows={3} maxLength={4000} placeholder="Commencement, completion, advance, bond, delay damages, retention, warranties" /></label>
                <div><button type="submit">Create draft profile</button></div>
              </form>
            </details>
          )}
        </Section>

        <Section id="gates" title="Stage review and handover" status={gateStatus} open={open === "gates"}>
          {GATE_STAGES.map((n) => {
            const list = gates.filter((g) => g.stage === n);
            return (
              <div key={n}>
                <h3 style={{ margin: "4px 0" }}>{stageName(n)} <span className="muted" style={{ fontWeight: 400 }}>· {n === 6 ? (status === "completed" ? "Completed" : status === "handover_review" ? "In handover review" : "Handover") : stageState(n)}</span></h3>
                {!list.length ? <p className="muted" style={{ margin: 0 }}>No review items set.</p> : (
                  <ul className="stage-list" style={{ margin: 0 }}>{list.map((g) => (
                    <li key={g.id}>
                      <span className={g.met_at ? "budget-ok" : g.required ? "overdue" : "muted"}>{g.met_at ? "✓" : "○"}</span> {g.item}{!g.required && <span className="muted"> (optional)</span>}
                      {g.met_at ? <div className="muted">{g.evidence_issue_id ? issueLabel(g.evidence_issue_id) : g.evidence_note} · {who(g.meter as unknown as Person)}, {dayTime(g.met_at)}</div>
                        : canEdit && (
                        <form action={recordEvidence} className="row" style={{ gap: 6, alignItems: "end", marginTop: 4 }}>
                          <input type="hidden" name="id" value={id} /><input type="hidden" name="item" value={g.id} />
                          <label>Issued document<select name="evidence_issue_id" defaultValue=""><option value="">None</option>
                            {(issues ?? []).map((i) => <option key={i.id} value={i.id}>{issueLabel(i.id)}</option>)}</select></label>
                          <label>or note<input name="evidence_note" maxLength={2000} placeholder="e.g. Design review minutes DRM-04" /></label>
                          <button type="submit" className="back">Record evidence</button>
                        </form>)}
                    </li>))}</ul>
                )}
                {n <= 5 && canApprove && ["active", "emo_decision"].includes(status) && stageState(n) !== "Completed" && (
                  <form action={recordStageFromWorkspace} className="row" style={{ gap: 6, alignItems: "end", marginTop: 6 }}>
                    <input type="hidden" name="id" value={id} /><input type="hidden" name="stage" value={n} />
                    <label>Record<select name="kind" defaultValue="completed"><option value="entered">Entered</option><option value="completed">Completed</option><option value="skipped">Skipped</option></select></label>
                    <label>On<input type="date" name="occurred_on" required defaultValue={today} max={today} /></label>
                    <label>Reason or evidence<input name="reason" maxLength={500} placeholder="Required for a skip" /></label>
                    <button type="submit" className="back">Record stage {n}</button>
                  </form>
                )}
              </div>);
          })}
          {canApprove && status !== "completed" && (
            <details><summary>Add a stage review item</summary>
              <form action={addGateItem} className="form" style={{ marginTop: 10 }}>
                <input type="hidden" name="id" value={id} />
                <div className="grid2">
                  <label>Stage<select name="stage">{GATE_STAGES.map((n) => <option key={n} value={n}>{stageName(n)}</option>)}</select></label>
                  <label>Item<input name="item" required maxLength={200} placeholder="e.g. Fire strategy approved by Civil Defence" /></label>
                  <label className="row" style={{ alignItems: "center", gap: 8 }}><input type="checkbox" name="required" defaultChecked style={{ width: "auto" }} /> Required for the stage gate</label>
                </div>
                <div><button type="submit">Add item</button></div>
              </form>
            </details>
          )}

          <h3 style={{ marginBottom: 0 }}>Handover package</h3>
          {status === "active" && (block.length ? (
            <div><p style={{ margin: 0 }}>Not ready for handover:</p><ul style={{ margin: 0 }}>{block.map((x) => <li key={x}>{x}</li>)}</ul></div>
          ) : <p className="budget-ok" style={{ margin: 0 }}>✓ Readiness checks passed.</p>)}
          {status === "active" && canApprove && !block.length && (eligible.length ? (
            <form action={submitHandover} className="form">
              <input type="hidden" name="id" value={id} />
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="muted">Documents in the package (current revisions issued to the shared JRF for handover or as record)</legend>
                {eligible.map((i) => <label key={i.id} className="row" style={{ gap: 8, alignItems: "center" }}><input type="checkbox" name="issue" value={i.id} defaultChecked style={{ width: "auto" }} /> {issueLabel(i.id)}</label>)}
              </fieldset>
              <label>Note to the department head (optional)<textarea name="note" rows={2} maxLength={2000} /></label>
              <div><button type="submit">Submit package and hand over</button></div>
            </form>
          ) : <p className="muted" style={{ margin: 0 }}>Issue the handover documents to the shared JRF (purpose For handover or As record) in Document Control first.</p>)}
          <HandoverPackages pkgs={pkgs} />

          <h3 style={{ marginBottom: 0 }}>Owner records after handover</h3>
          {!evs.filter((x) => x.stage >= 7).length ? <p className="muted" style={{ margin: 0 }}>None yet. Stage 7 (in use) and Stage 8 (end of life) are recorded on the <Link href={`/jrf/${id}?open=operation#operation`}>shared JRF</Link> after completion.</p> : (
            <ul style={{ margin: 0 }}>{evs.filter((x) => x.stage >= 7).map((x, k) => <li key={k}>{stageName(x.stage)} · {x.kind} · {date(x.occurred_on)} · {x.owner}{x.disposition ? ` · ${x.disposition}` : ""}</li>)}</ul>
          )}
        </Section>

        <Section id="team" title="Team and permissions" status={`${members?.length ?? 0} member${members?.length === 1 ? "" : "s"}`} open={open === "team"}>
          <div className="scroll"><table>
            <thead><tr><th>Person</th><th>Role</th><th>Discipline</th><th>Added</th>{canManage && <th></th>}</tr></thead>
            <tbody>{(members ?? []).map((mm) => (
              <tr key={mm.user_id + mm.role}><td>{who(mm.person as unknown as Person)}</td><td>{DELIVERY_ROLE[mm.role]}</td><td>{mm.discipline}</td><td>{dayTime(mm.added_at)}</td>
                {canManage && <td><form action={removeMember}><input type="hidden" name="id" value={id} /><input type="hidden" name="user_id" value={mm.user_id} />
                  <input type="hidden" name="role" value={mm.role} /><button type="submit" className="back">Remove</button></form></td>}</tr>
            ))}</tbody></table></div>
          <p className="muted" style={{ margin: 0 }}>Project lead: manages the project, stage gates, forecasts and formal issues. Discipline lead: works on and reviews their discipline. Team member: works and submits updates. Document controller: registers documents, routes reviews and records formal issues. Only HAI staff can be members; consultants and contractors have no access.</p>
          {canManage && <>
            <form action={addMember} className="form">
              <input type="hidden" name="id" value={id} />
              <div className="grid2">
                <label>Person<select name="user_id" required defaultValue=""><option value="" disabled>Choose HAI staff</option>
                  {activeHai.map((h) => <option key={h.user_id} value={h.user_id}>{names.get(h.user_id)}</option>)}</select></label>
                <label>Role<select name="role" required>{DELIVERY_ROLES.map((r) => <option key={r} value={r}>{DELIVERY_ROLE[r]}</option>)}</select></label>
                <label>Discipline (optional)<input name="discipline" maxLength={60} placeholder="e.g. MEP, Civil, Architecture" /></label>
              </div>
              <div><button type="submit">Add member</button></div>
            </form>
            <form action={setLead} className="row" style={{ gap: 8, alignItems: "end" }}>
              <input type="hidden" name="id" value={id} />
              <label>HAI lead<select name="lead_id" defaultValue={ws.lead_id ?? ""}><option value="">Not assigned</option>
                {activeHai.map((h) => <option key={h.user_id} value={h.user_id}>{names.get(h.user_id)}</option>)}</select></label>
              <button type="submit" className="back">Change lead</button>
            </form>
          </>}
        </Section>

        <Section id="history" title="History" status={lastLog ? `Last updated ${dayTime(lastLog.created_at)}` : "No activity yet"} open={open === "history"}>
          {!log?.length ? <p className="muted">No activity yet.</p> : (
            <ol className="timeline">{log.map((e) => {
              const d = (e.detail ?? {}) as Record<string, string>;
              const subject = d.user_id ? names.get(d.user_id) ?? "" : d.to ? names.get(d.to) ?? "" : "";
              return (<li key={e.id}><strong>{who(e.actor as unknown as Person) || "System"}</strong> <span className="muted">{dayTime(e.created_at)}</span>
                <div>{LOG_LABEL[e.action] ?? e.action.replaceAll("_", " ")}{subject ? `: ${subject}` : ""}{d.role ? ` as ${DELIVERY_ROLE[d.role] ?? d.role}` : ""}</div></li>);
            })}</ol>
          )}
        </Section>
      </div>
    </>
  );
}
