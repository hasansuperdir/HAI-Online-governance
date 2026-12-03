import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import StickyHeader, { type Metrics } from "@/components/StickyHeader";
import Section from "@/components/Section";
import SectionNav from "@/components/SectionNav";
import { CLOSED, HOLDER_LABEL, STATUS_LABEL, type Holder, type Status } from "@/lib/workflow";
import { stageName, stageNote } from "@/lib/lifecycle";
import { DELIVERY_ROLE, DELIVERY_ROLES, LOG_LABEL, PURPOSE, REVIEW_STATE, VISIBILITY } from "@/lib/delivery";
import { date, dayTime, isOverdue } from "@/lib/format";
import { addMember, registerDocument, removeMember, setLead } from "../actions";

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

  const [{ data: o }, { data: members }, { data: log }, { data: metricsRows, error: metricsError }, { data: canManage }, { data: hai }, { data: docs, error: docsError }, { data: canEdit }] = await Promise.all([
    supabase.from("jrf_overview").select("*").eq("id", id).single(),
    supabase.from("delivery_members").select("user_id, role, discipline, added_at, person:profiles!delivery_members_user_id_fkey(full_name, email)").eq("jrf_id", id).order("added_at"),
    supabase.from("delivery_log").select("id, action, detail, created_at, actor:profiles!delivery_log_actor_id_fkey(full_name, email)").eq("jrf_id", id).order("id", { ascending: false }).limit(200),
    supabase.rpc("project_metrics", { p_jrf: id }),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "manage" }),
    supabase.from("user_roles").select("user_id, person:profiles!user_roles_user_id_fkey(full_name, email, is_active)").eq("role", "hai"),
    supabase.from("delivery_doc_status").select("*").eq("jrf_id", id).order("doc_no"),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "edit" }),
  ]);
  if (!o) notFound();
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
        eta={o.eta} etaManual={Boolean(o.eta_is_manual)} />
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
          <p className="muted" style={{ margin: 0 }}>Programme, cost and progress, actions and risks, and stage review and handover are added to this workspace in the next build steps.</p>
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
