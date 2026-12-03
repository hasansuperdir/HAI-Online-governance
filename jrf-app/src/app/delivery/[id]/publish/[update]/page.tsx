import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import StickyHeader, { type Metrics } from "@/components/StickyHeader";
import { CLOSED, HOLDER_LABEL, STATUS_LABEL, type Holder, type Status } from "@/lib/workflow";
import { stageNote } from "@/lib/lifecycle";
import { previewMetrics } from "@/lib/delivery";
import { date, dayTime, isOverdue, qar } from "@/lib/format";
import { publishUpdate } from "../../../actions";

type Person = { full_name: string; email: string } | null;
const who = (p: unknown) => (p as Person)?.full_name || (p as Person)?.email || "";

// Preview: the shared JRF header exactly as it will look once this update is published.
export default async function PublishPreview({ params, searchParams }: {
  params: Promise<{ id: string; update: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const { id, update } = await params;
  const { error } = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  const { data: u } = await supabase.from("delivery_updates")
    .select("id, status_date, pv, ev, ac, etc_bottom_up, forecast_finish, evidence, prepared_at, published_at, preparer:profiles!delivery_updates_prepared_by_fkey(full_name, email), publisher:profiles!delivery_updates_published_by_fkey(full_name, email)")
    .eq("id", update).eq("jrf_id", id).maybeSingle();
  if (!u) notFound();
  const [{ data: o }, { data: current, error: curError }, { data: bl }, { data: canPublish }] = await Promise.all([
    supabase.from("jrf_overview").select("*").eq("id", id).single(),
    supabase.rpc("project_metrics", { p_jrf: id }),
    supabase.from("project_baselines").select("version, bac, baseline_start, baseline_finish").eq("jrf_id", id).not("approved_at", "is", null).order("version", { ascending: false }).limit(1).maybeSingle(),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "approve" }),
  ]);
  if (!o) notFound();
  const status = o.status as Status;
  const closed = CLOSED.includes(status);
  const stage = o.current_riba_stage as number | null;
  const cur = (Array.isArray(current) ? current[0] : null) as Metrics | null;
  const next = { ...previewMetrics(u, bl, cur?.requested ?? null), target_date: cur?.target_date ?? null } as Metrics;
  const header = (m: Metrics | null, err = false) => (
    <StickyHeader jrfNo={o.jrf_no} projectCode={o.project_code} title={o.project_name ?? o.title} statusLabel={STATUS_LABEL[status]}
      stage={stage} stageNote={stageNote(stage, status)} waitingFor={o.holder ? HOLDER_LABEL[o.holder as Exclude<Holder, null>] : "nobody"}
      dueAt={o.due_at} overdue={!closed && isOverdue(o.due_at)} closed={closed} hasAction={false} returned={false}
      suspended={status === "suspended"} m={m} metricsError={err} eta={o.eta} etaManual={Boolean(o.eta_is_manual)} />
  );
  const newer = cur?.status_date && cur.status_date > u.status_date;

  return (
    <>
      <p className="crumbs"><Link href="/delivery">Project Delivery</Link> / <Link href={`/delivery/${id}?open=cost#cost`}>{o.jrf_no}</Link> / Publish update</p>
      <h1>Publish update to JRF</h1>
      {error && <p className="card error" role="alert">{error}</p>}
      <section className="card">
        <h2>The update</h2>
        <div className="kv">
          <span className="muted">Status date</span><span>{date(u.status_date)}</span>
          <span className="muted">PV / EV / AC</span><span>{qar(u.pv)} / {qar(u.ev)} / {qar(u.ac)}</span>
          <span className="muted">ETC (HAI forecast)</span><span>{u.etc_bottom_up != null ? qar(u.etc_bottom_up) : "Not given, EAC uses BAC / CPI"}</span>
          <span className="muted">Forecast finish</span><span>{date(u.forecast_finish) || "Not given"}</span>
          <span className="muted">Evidence</span><span style={{ whiteSpace: "pre-wrap" }}>{u.evidence}</span>
          <span className="muted">Prepared</span><span>{who(u.preparer)}, {dayTime(u.prepared_at)}</span>
          {u.published_at && <><span className="muted">Published</span><span>{who(u.publisher)}, {dayTime(u.published_at)}</span></>}
        </div>
      </section>

      {!u.published_at && <>
        <h2 style={{ marginBottom: 4 }}>Shared JRF header now</h2>
        <div className="preview-frame">{header(cur, Boolean(curError))}</div>
        <h2 style={{ marginBottom: 4 }}>After publishing</h2>
        {!bl ? <p className="card error">Awaiting approved baseline. EMO must approve a baseline on the shared JRF before progress can be published.</p>
          : <div className="preview-frame">{header(next)}</div>}
        {newer && <p className="card error">A later status date ({date(cur!.status_date)}) is already published, so this update cannot be published.</p>}
        <section className="card">
          {canPublish ? (
            <form action={publishUpdate} className="row" style={{ gap: 12, alignItems: "center" }}>
              <input type="hidden" name="id" value={id} /><input type="hidden" name="update" value={u.id} />
              <button type="submit" disabled={!bl || Boolean(newer)}>Publish update to JRF</button>
              <span className="muted">Publishing is recorded in the project log and cannot be undone. A correction is a newer update.</span>
            </form>
          ) : <p className="muted" style={{ margin: 0 }}>The project lead publishes updates to the shared JRF.</p>}
          <p style={{ margin: "8px 0 0" }}><Link href={`/delivery/${id}?open=cost#cost`}>Back to the workspace</Link></p>
        </section>
      </>}
    </>
  );
}
