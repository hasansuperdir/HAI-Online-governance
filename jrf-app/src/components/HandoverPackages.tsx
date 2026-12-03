import { supabaseServer } from "@/lib/supabase/server";
import { PURPOSE } from "@/lib/delivery";
import { dayTime } from "@/lib/format";

type Person = { full_name: string; email: string } | null;
const who = (p: unknown) => (p as Person)?.full_name || (p as Person)?.email || "";

export type Pkg = {
  id: string; revision: number; note: string; submitted_at: string; decision: string | null; decision_note: string; decided_at: string | null;
  submitter: string; decider: string;
  docs: { issue_id: string; doc_no: string; title: string; rev: string; purpose: string; transmittal_ref: string; href?: string }[];
};

// Handover package revisions with their issued documents. Row security decides what the viewer sees.
export async function loadPackages(jrfId: string): Promise<Pkg[]> {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("delivery_handover_packages")
    .select("id, revision, note, submitted_at, decision, decision_note, decided_at, submitter:profiles!delivery_handover_packages_submitted_by_fkey(full_name, email), decider:profiles!delivery_handover_packages_decided_by_fkey(full_name, email), contents:delivery_handover_contents(issue:delivery_doc_issues(id, purpose, transmittal_ref, revision:delivery_doc_revisions(rev, path), document:delivery_documents(doc_no, title)))")
    .eq("jrf_id", jrfId).order("revision", { ascending: false });
  type Row = { issue: { id: string; purpose: string; transmittal_ref: string; revision: { rev: string; path: string } | null; document: { doc_no: string; title: string } | null } | null };
  const pkgs = (data ?? []).map((p) => ({
    ...p, submitter: who(p.submitter), decider: who(p.decider),
    rows: ((p.contents ?? []) as unknown as Row[]).map((c) => c.issue).filter(Boolean) as NonNullable<Row["issue"]>[],
  }));
  const paths = [...new Set(pkgs.flatMap((p) => p.rows.map((r) => r.revision?.path).filter(Boolean) as string[]))];
  const signed = paths.length ? (await supabase.storage.from("delivery-docs").createSignedUrls(paths, 600)).data ?? [] : [];
  return pkgs.map((p) => ({
    id: p.id, revision: p.revision, note: p.note, submitted_at: p.submitted_at, decision: p.decision, decision_note: p.decision_note, decided_at: p.decided_at,
    submitter: p.submitter, decider: p.decider,
    docs: p.rows.map((r) => ({
      issue_id: r.id, doc_no: r.document?.doc_no ?? "", title: r.document?.title ?? "", rev: r.revision?.rev ?? "", purpose: r.purpose,
      transmittal_ref: r.transmittal_ref, href: signed.find((s) => s.path === r.revision?.path)?.signedUrl ?? undefined,
    })),
  }));
}

export default function HandoverPackages({ pkgs }: { pkgs: Pkg[] }) {
  if (!pkgs.length) return <p className="muted" style={{ margin: 0 }}>No handover package submitted yet.</p>;
  return (
    <div style={{ display: "grid", gap: 12 }}>
      {pkgs.map((p, i) => (
        <div key={p.id} className={i > 0 ? "muted" : undefined}>
          <p style={{ margin: 0 }}><strong>Package revision {p.revision}</strong> · submitted {dayTime(p.submitted_at)} by {p.submitter}
            {" · "}{p.decision === "accepted" ? <strong>Accepted</strong> : p.decision === "returned" ? <strong className="overdue">Returned</strong> : <strong>Waiting for the department head</strong>}
            {p.decided_at ? ` by ${p.decider}, ${dayTime(p.decided_at)}` : ""}</p>
          {p.note && <p style={{ margin: "4px 0" }}>{p.note}</p>}
          {p.decision_note && <p style={{ margin: "4px 0" }}>Decision note: {p.decision_note}</p>}
          <ul style={{ margin: "4px 0 0" }}>{p.docs.map((d) => (
            <li key={d.issue_id}>{d.href ? <a href={d.href} target="_blank" rel="noreferrer">{d.doc_no}</a> : d.doc_no} Rev {d.rev} · {d.title} · {PURPOSE[d.purpose]} · {d.transmittal_ref}</li>
          ))}</ul>
        </div>
      ))}
    </div>
  );
}
