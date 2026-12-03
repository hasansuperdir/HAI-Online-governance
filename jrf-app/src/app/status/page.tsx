import { stageName } from "@/lib/lifecycle";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { HOLDER_LABEL, STATUS_LABEL, type Holder, type Status } from "@/lib/workflow";

import { date, dayTime, isOverdue } from "@/lib/format";

export default async function StatusPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const term = (q ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const supabase = await supabaseServer();
  // Same character set as project codes (letters, digits, hyphen), so every saved code can be found.
  const { data: rows, error } = term
    ? await supabase.from("jrf_overview").select("*").or(`jrf_no.eq.${term},project_code.eq.${term}`)
    : { data: null, error: null };
  // A JRF number match wins over a project code match.
  const o = rows?.find((r) => r.jrf_no === term) ?? rows?.[0];
  return (
    <>
      <h1>Status</h1>
      <form className="card row" method="get">
        <label style={{ flex: "1 1 260px" }}>JRF number or project code<input id="q" name="q" defaultValue={q} placeholder="JRF-2026-001 or A200" required /></label>
        <button type="submit" style={{ alignSelf: "end" }}>Look up</button>
      </form>
      {term && error && <p className="card error">The search failed. Try again.</p>}
      {term && !error && !o && <p className="card">No request {term} that you are allowed to see.</p>}
      {o && (
        <section className="card kv">
          <span className="muted">Request</span><span><Link href={`/jrf/${o.id}`}>{o.jrf_no}{o.project_code ? ` / ${o.project_code}` : ""}</Link> {o.project_name ?? o.title}</span>
          <span className="muted">Where it is</span><span><strong>{STATUS_LABEL[o.status as Status]}</strong></span>
          <span className="muted">With</span><span>{o.holder ? `${HOLDER_LABEL[o.holder as Exclude<Holder, null>]}: ${o.waiting_for ?? ""}` : "Closed"}</span>
          <span className="muted">Respond by</span><span className={o.holder && isOverdue(o.due_at) ? "overdue" : ""}>{o.holder ? `${isOverdue(o.due_at) ? "Overdue: " : ""}${dayTime(o.due_at)}` : "Closed"}</span>
          <span className="muted">Stage</span><span>{o.current_riba_stage != null ? stageName(o.current_riba_stage) : "Not started"}</span>
          <span className="muted">Last update</span><span>{dayTime(o.updated_at)}</span>
          <span className="muted">Estimated finish</span><span className={o.eta_is_manual ? "manual" : ""}>{date(o.eta) || "Not planned yet"}{o.eta ? (o.eta_is_manual ? " (forecast set by HAI)" : " (forecast from stage plan)") : ""}</span>
          <span className="muted">Change orders</span><span>{o.change_order_count}</span>
        </section>
      )}
    </>
  );
}
