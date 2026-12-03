import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { OUTCOME, PURPOSE, PURPOSE_NEEDS_ACCEPTANCE, REVIEW_STATE, VISIBILITY, supersededBy } from "@/lib/delivery";
import { date, dayTime } from "@/lib/format";
import { issueDocument, recordReview } from "../../../actions";
import RevisionUpload from "./RevisionUpload";

type Person = { full_name: string; email: string } | null;
const who = (p: unknown) => (p as Person)?.full_name || (p as Person)?.email || "";
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// Suggest the next revision code: P01 -> P02, C1 -> C2.
function nextRev(rev: string | undefined) {
  if (!rev) return "P01";
  const m = rev.match(/^(.*?)(\d+)$/);
  return m ? m[1] + String(Number(m[2]) + 1).padStart(m[2].length, "0") : "";
}

export default async function DocumentPage({ params, searchParams }: {
  params: Promise<{ id: string; doc: string }>; searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const { id, doc } = await params;
  const { error, ok } = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  // Only project members and module administrators reach this page; shared readers see issued revisions on the JRF.
  const { data: canView } = await supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "view" });
  if (!canView) notFound();
  const { data: d } = await supabase.from("delivery_documents")
    .select("id, jrf_id, doc_no, title, discipline, doc_type, created_at, creator:profiles!delivery_documents_created_by_fkey(full_name, email)")
    .eq("id", doc).eq("jrf_id", id).maybeSingle();
  if (!d) notFound();

  const [{ data: revs }, { data: reviews }, { data: issues }, { data: o }, { data: canEdit }, { data: canReview }, { data: canIssue }] = await Promise.all([
    supabase.from("delivery_doc_revisions").select("id, rev, path, file_name, size_bytes, note, review_due, submitted_at, submitted_by, submitter:profiles!delivery_doc_revisions_submitted_by_fkey(full_name, email)")
      .eq("document_id", doc).order("submitted_at", { ascending: false }),
    supabase.from("delivery_doc_reviews").select("revision_id, outcome, comments, reviewed_at, reviewer:profiles!delivery_doc_reviews_reviewer_id_fkey(full_name, email)").eq("jrf_id", id),
    supabase.from("delivery_doc_issues").select("id, revision_id, document_id, purpose, visibility, recipients, transmittal_ref, issued_at, issuer:profiles!delivery_doc_issues_issued_by_fkey(full_name, email)")
      .eq("document_id", doc).order("issued_at", { ascending: false }),
    supabase.from("jrf_overview").select("jrf_no, project_code, project_name, title").eq("id", id).single(),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "edit" }),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "review" }),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "issue" }),
  ]);
  const { data: isAdmin } = await supabase.rpc("is_delivery_admin", { uid: user.id });
  const revList = revs ?? [];
  const revMap = new Map(revList.map((r) => [r.id, r]));
  const reviewOf = new Map((reviews ?? []).map((v) => [v.revision_id, v]));
  const signed = revList.length ? (await supabase.storage.from("delivery-docs").createSignedUrls(revList.map((r) => r.path), 600)).data ?? [] : [];
  const linkFor = (p: string) => signed.find((s) => s.path === p)?.signedUrl;
  const superseded = supersededBy(issues ?? [], revMap);

  const latest = revList[0];
  const latestReview = latest ? reviewOf.get(latest.id) : undefined;
  const state = !latest ? "no_revision" : latestReview ? latestReview.outcome : "in_review";
  const canSubmit = Boolean(canEdit) && (!latest || Boolean(latestReview));
  const ownRevision = latest?.submitted_by === user.id && !isAdmin;
  const canRecord = Boolean(canReview) && latest && !latestReview && !ownRevision;
  const issuable = latest && latestReview?.outcome !== "revise_resubmit";
  const accepted = latestReview && latestReview.outcome !== "revise_resubmit";

  return (
    <>
      <p className="crumbs"><Link href="/delivery">Project Delivery</Link> / <Link href={`/delivery/${id}?open=documents#documents`}>{o?.jrf_no}</Link> / {d.doc_no}</p>
      <h1 style={{ marginBottom: 4 }}>{d.doc_no} · {d.title}</h1>
      <p className="muted" style={{ marginTop: 0 }}>{[d.discipline, d.doc_type].filter(Boolean).join(" · ")}{d.discipline || d.doc_type ? " · " : ""}Registered {dayTime(d.created_at)} by {who(d.creator)}
        {" · "}Current: {latest ? `Rev ${latest.rev}, ${REVIEW_STATE[state]}` : REVIEW_STATE.no_revision}</p>
      {error && <p className="card error" role="alert">{error}</p>}
      {ok && <p className="card" role="status">{ok}</p>}

      <section className="card">
        <h2>Revisions</h2>
        {!revList.length ? <p className="muted">No revision yet.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Rev</th><th>File</th><th>Submitted</th><th>Review</th></tr></thead>
            <tbody>{revList.map((r) => {
              const v = reviewOf.get(r.id);
              const late = !v && r.review_due && r.review_due < new Date().toISOString().slice(0, 10);
              return (
                <tr key={r.id}>
                  <td><strong>{r.rev}</strong>{r.id !== latest?.id && <div className="muted">Superseded</div>}</td>
                  <td>{linkFor(r.path) ? <a href={linkFor(r.path) ?? undefined} target="_blank" rel="noopener">{r.file_name}</a> : r.file_name} <span className="muted">{kb(Number(r.size_bytes))}</span>
                    {r.note && <div className="muted">{r.note}</div>}</td>
                  <td>{dayTime(r.submitted_at)}<div className="muted">{who(r.submitter)}</div></td>
                  <td>{v ? <><strong>{OUTCOME[v.outcome]}</strong><div className="muted">{who(v.reviewer)}, {dayTime(v.reviewed_at)}</div>{v.comments && <div>{v.comments}</div>}</>
                    : <span className={late ? "overdue" : "muted"}>In review{r.review_due ? `${late ? ", overdue since" : ", due"} ${date(r.review_due)}` : ""}</span>}</td>
                </tr>);
            })}</tbody></table></div>
        )}
        {canSubmit && <><h3 style={{ marginBottom: 0 }}>Submit {latest ? "next" : "first"} revision</h3><RevisionUpload jrfId={id} docId={doc} suggested={nextRev(latest?.rev)} /></>}
        {canEdit && latest && !latestReview && <p className="muted" style={{ margin: 0 }}>The next revision can be submitted once Rev {latest.rev} has a review outcome.</p>}
      </section>

      {latest && !latestReview && (
        <section className="card">
          <h2>Record review of Rev {latest.rev}</h2>
          {canRecord ? (
            <form action={recordReview} className="form">
              <input type="hidden" name="id" value={id} /><input type="hidden" name="doc" value={doc} /><input type="hidden" name="revision_id" value={latest.id} />
              <fieldset className="row" style={{ border: 0, padding: 0, gap: 16 }}>
                <legend className="muted">Outcome</legend>
                {Object.entries(OUTCOME).map(([k, l]) => <label key={k} className="row" style={{ gap: 6 }}><input type="radio" name="outcome" value={k} required style={{ width: "auto" }} /> {l}</label>)}
              </fieldset>
              <label>Comments (required unless Accepted)<textarea name="comments" rows={3} maxLength={4000} /></label>
              <div><button type="submit">Record outcome</button></div>
            </form>
          ) : <p className="muted" style={{ margin: 0 }}>{ownRevision && canReview ? "You submitted this revision, so another reviewer records the outcome." : "The project lead, a discipline lead or the document controller records the outcome."}</p>}
        </section>
      )}

      <section className="card">
        <h2>Formal issues</h2>
        {!issues?.length ? <p className="muted">Not issued yet.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Transmittal</th><th>Rev</th><th>Purpose</th><th>Visibility</th><th>Recipients</th><th>Issued</th></tr></thead>
            <tbody>{issues.map((i) => (
              <tr key={i.id}>
                <td>{i.transmittal_ref}</td>
                <td>{revMap.get(i.revision_id)?.rev}{superseded.has(i.id) && <div className="muted">Superseded by Rev {superseded.get(i.id)}</div>}</td>
                <td>{PURPOSE[i.purpose]}</td><td>{VISIBILITY[i.visibility]}</td><td>{i.recipients}</td>
                <td>{dayTime(i.issued_at)}<div className="muted">{who(i.issuer)}</div></td>
              </tr>))}</tbody></table></div>
        )}
        {canIssue && issuable ? (
          <form action={issueDocument} className="form">
            <h3 style={{ margin: 0 }}>Issue Rev {latest.rev}</h3>
            <input type="hidden" name="id" value={id} /><input type="hidden" name="doc" value={doc} /><input type="hidden" name="revision_id" value={latest.id} />
            <div className="grid2">
              <label>Purpose<select name="purpose" required defaultValue="">
                <option value="" disabled>Choose</option>
                {Object.entries(PURPOSE).map(([k, l]) => <option key={k} value={k} disabled={!accepted && PURPOSE_NEEDS_ACCEPTANCE.includes(k)}>{l}{!accepted && PURPOSE_NEEDS_ACCEPTANCE.includes(k) ? " (needs acceptance)" : ""}</option>)}</select></label>
              <label>Visibility<select name="visibility" required defaultValue="project_team">
                {Object.entries(VISIBILITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label>Recipients<input name="recipients" required maxLength={500} placeholder="e.g. EMO, Facilities, HAI site team" /></label>
              <label>Transmittal reference<input name="transmittal_ref" required maxLength={60} placeholder="e.g. TR-A201-004" /></label>
            </div>
            <p className="muted" style={{ margin: 0 }}>Shared JRF makes this revision and its file visible on the shared request to everyone who can see the request. Project team only keeps it inside HAI. An issue cannot be withdrawn; a later revision supersedes it.</p>
            <div><button type="submit">Record formal issue</button></div>
          </form>
        ) : canIssue && latest ? <p className="muted" style={{ margin: 0 }}>Rev {latest.rev} was returned to revise and resubmit, so it cannot be issued.</p>
          : !canIssue ? <p className="muted" style={{ margin: 0 }}>The project lead or the document controller records formal issues.</p> : null}
      </section>
    </>
  );
}
