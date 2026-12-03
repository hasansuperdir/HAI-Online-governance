import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import Section from "@/components/Section";
import { CLOCK_TYPE, CLOSE_OUTCOME, CONTRACT_STATUS, PARTY_ROLE, RESPONSIBLE, SCOPE, UNIT, eventLabel } from "@/lib/delivery";
import { clockSummary, loadClocks, type Clock } from "@/lib/contracts";
import { date, dayTime, qar } from "@/lib/format";
import { activateContract, addCandidate, addParty, addRule, closeDeadline, decideRule, recordEvent, recordReceipt, revokeParty, verifyContract } from "../../../actions";

type Person = { full_name: string; email: string } | null;
const who = (p: unknown) => (p as Person)?.full_name || (p as Person)?.email || "";
const period = (d: number, u: string) => `${d} ${UNIT[u] ?? u}`;

export default async function ContractPage({ params, searchParams }: {
  params: Promise<{ id: string; contract: string }>; searchParams: Promise<{ error?: string; ok?: string; open?: string }>;
}) {
  const { id, contract } = await params;
  const { error, ok } = await searchParams;
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();
  // Row security returns the profile only to project members and module administrators.
  const { data: k } = await supabase.from("delivery_contracts").select("*").eq("id", contract).eq("jrf_id", id).maybeSingle();
  if (!k) notFound();

  const [{ data: o }, { data: parties }, { data: rules }, { data: cands }, { data: decisions }, { data: events }, { data: canEdit }, { data: canApprove }, { data: isAdmin }, { data: members }, clocksRes] = await Promise.all([
    supabase.from("jrf_overview").select("jrf_no, title, project_name").eq("id", id).single(),
    supabase.from("delivery_contract_parties").select("*, person:profiles!delivery_contract_parties_user_id_fkey(full_name, email)").eq("contract_id", contract).order("created_at"),
    supabase.from("delivery_clause_rules").select("*").eq("contract_id", contract).order("created_at"),
    supabase.from("delivery_rule_candidates").select("*").order("created_at"),
    supabase.from("delivery_rule_decisions").select("*, decider:profiles!delivery_rule_decisions_decided_by_fkey(full_name, email)").order("version", { ascending: false }),
    supabase.from("delivery_contract_events").select("*, recorder:profiles!delivery_contract_events_recorded_by_fkey(full_name, email)").eq("contract_id", contract).order("recorded_at", { ascending: false }),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "edit" }),
    supabase.rpc("delivery_can", { uid: user.id, p_jrf: id, perm: "approve" }),
    supabase.rpc("is_delivery_admin", { uid: user.id }),
    supabase.from("delivery_members").select("user_id, person:profiles!delivery_members_user_id_fkey(full_name, email)").eq("jrf_id", id),
    loadClocks(supabase, [contract]),
  ]);
  const ruleList = rules ?? [];
  const ruleIds = new Set(ruleList.map((r) => r.id));
  const candList = (cands ?? []).filter((c) => ruleIds.has(c.rule_id));
  const decList = (decisions ?? []).filter((d) => ruleIds.has(d.rule_id));
  const active = k.status === "active";
  const { clocks, error: clockError } = clocksRes;
  const sum = clockSummary(clocks);
  const triggers = [...new Set(ruleList.map((r) => r.trigger_event))].sort();
  const people = new Map<string, string>();
  (members ?? []).forEach((m) => people.set(m.user_id, who(m.person)));
  const byEvent = new Map<string, Clock[]>();
  clocks.forEach((c) => byEvent.set(c.lead.event_id, [...(byEvent.get(c.lead.event_id) ?? []), c]));
  const now = Date.now();

  return (
    <>
      <p className="crumbs"><Link href="/delivery">Project Delivery</Link> / <Link href={`/delivery/${id}?open=contracts#contracts`}>{o?.jrf_no}</Link> / Contract</p>
      <div className="jrf-main" style={{ display: "grid", gap: 16 }}>
        <div>
          <h1 style={{ margin: 0 }}>{k.name}</h1>
          <p className="muted" style={{ margin: "4px 0 0" }}>{o?.project_name ?? o?.title}</p>
        </div>
        {error && <p className="card error" role="alert">{error}</p>}
        {ok && <p className="card" role="status">{ok}</p>}

        <div className="card" style={{ display: "grid", gap: 6 }}>
          <p style={{ margin: 0 }}><span className={`pill${active ? "" : " manual"}`}>{CONTRACT_STATUS[k.status]}</span>
            {" "}{sum.next ? <>Next {sum.next.lead.firm ? "contract deadline" : "candidate deadline"}: <strong>{dayTime(sum.next.lead.due_at)}</strong>, {sum.next.lead.clause} {sum.next.lead.action}</> : "No open clocks"}
            {sum.overdue ? <span className="overdue"> · {sum.overdue} overdue</span> : null}</p>
          {!active && <p className="muted" style={{ margin: 0 }}>All dates on this page are candidates for review. No contractual clock or role power applies until the executed agreement, award letter and approved appendix are recorded and verified, the Engineer appointment is received by both parties, and a module administrator activates the profile. Nothing here marks a notice valid, issues a certificate or approves a decision.</p>}
          <p className="muted" style={{ margin: 0 }}>Working days skip Friday and Saturday. Qatar public holidays are not loaded yet, so check working-day dates against the holiday calendar.</p>
        </div>

        <Section id="profile" title="Contract profile" status={CONTRACT_STATUS[k.status]} open>
          <div className="kv">
            <span className="muted">Form</span><span>{k.edition || "Not recorded"}</span>
            <span className="muted">Contract sum</span><span>{k.contract_sum != null ? qar(k.contract_sum) : "Not recorded"}</span>
            <span className="muted">Basis</span><span style={{ whiteSpace: "pre-wrap" }}>{k.basis || "Not recorded"}</span>
            <span className="muted">Executed agreement</span><span>{k.executed_agreement_ref || <span className="manual">Not recorded</span>}</span>
            <span className="muted">Award letter</span><span>{k.award_letter_ref || <span className="manual">Not recorded</span>}</span>
            <span className="muted">Approved appendix</span><span>{k.appendix_ref || <span className="manual">Not recorded</span>}</span>
            {k.verified_at && <><span className="muted">Verified</span><span>{dayTime(k.verified_at)}</span></>}
            {k.activated_at && <><span className="muted">Activated</span><span>{dayTime(k.activated_at)}</span></>}
          </div>
          {isAdmin && k.status === "draft" && (
            <form action={verifyContract} className="form">
              <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} />
              <p className="muted" style={{ margin: 0 }}>Verify only against the complete executed documents.</p>
              <div className="grid2">
                <label>Executed agreement reference<input name="executed_agreement_ref" required maxLength={300} /></label>
                <label>Award letter reference<input name="award_letter_ref" required maxLength={300} /></label>
                <label>Approved appendix reference<input name="appendix_ref" required maxLength={300} /></label>
              </div>
              <div><button type="submit">Verify profile</button></div>
            </form>
          )}
          {isAdmin && k.status === "verified" && (
            <form action={activateContract} className="form">
              <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} />
              <p className="muted" style={{ margin: 0 }}>Activation makes decided periods firm and lets received appointments carry their powers.</p>
              <div><button type="submit">Activate profile</button></div>
            </form>
          )}
        </Section>

        <Section id="deadlines" title="Deadlines" status={clockError ? "Could not load" : `${sum.open} open${sum.overdue ? ` · ${sum.overdue} overdue` : ""}`} open>
          {clockError ? <p className="error">Deadlines could not be loaded. Refresh the page.</p>
            : !(events ?? []).length ? <p className="muted" style={{ margin: 0 }}>No events recorded yet. Record an instruction, notice, submission or certificate below to start its clocks.</p>
            : (events ?? []).map((e) => {
              const cs = byEvent.get(e.id) ?? [];
              const parallel = cs.some((c) => c.lead.parallel_clocks);
              return (
                <div key={e.id} style={{ display: "grid", gap: 6, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                  <p style={{ margin: 0 }}><strong>{eventLabel(e.event_key)}</strong> · {e.description} · {SCOPE[e.scope]}{e.scope_ref ? ` ${e.scope_ref}` : ""}</p>
                  <p className="muted" style={{ margin: 0 }}>
                    {e.issued_at ? `Issued ${dayTime(e.issued_at)}` : ""}{e.received_at ? ` · Received ${dayTime(e.received_at)}` : ""}{e.awareness_at ? ` · Aware ${dayTime(e.awareness_at)}` : ""}
                    {e.evidence ? ` · ${e.evidence}` : ""} · recorded by {who(e.recorder)}</p>
                  {parallel && <p className="manual" style={{ margin: 0 }}>Parallel clocks: this event starts more than one clause. Contracts review needed.</p>}
                  {!cs.length ? <p className="muted" style={{ margin: 0 }}>No rule is started by this event.</p> : (
                    <div className="scroll"><table>
                      <thead><tr><th>Clause</th><th>Action</th><th>Due</th><th>Period and source</th><th>State</th></tr></thead>
                      <tbody>{cs.map((c) => {
                        const late = !c.closure && new Date(c.lead.due_at).getTime() < now;
                        return (
                          <tr key={c.key}>
                            <td>{c.lead.clause}<div className="muted">{CLOCK_TYPE[c.lead.clock_type]}</div>{c.lead.pdf_pages ? <div className="muted">PDF p. {c.lead.pdf_pages}</div> : null}</td>
                            <td>{c.lead.action}<div className="muted">{RESPONSIBLE[c.lead.responsible]} · from {c.lead.starts_from}</div>
                              {c.lead.deemed_outcome ? <div className="manual">Review alert: {c.lead.deemed_outcome}</div> : null}</td>
                            <td className={late ? "overdue" : undefined}>{c.rows.map((r) => (
                              <div key={r.candidate_id} className={r === c.lead ? undefined : "muted"}>{dayTime(r.due_at)}{r.firm ? " (firm)" : ""}</div>))}</td>
                            <td>{c.rows.map((r) => <div key={r.candidate_id} className={r === c.lead ? undefined : "muted"}>{period(r.duration, r.unit)} · {r.source}</div>)}</td>
                            <td>{c.closure ? <>{CLOSE_OUTCOME[c.closure.outcome]}<div className="muted">{c.closure.evidence}</div></>
                              : <>{c.lead.firm ? "Firm" : "Candidate"}{c.lead.conflicting && !c.lead.firm ? <div className="manual">Conflicting periods: Contracts review</div> : null}
                                {late ? <div>Overdue</div> : null}
                                {canEdit && (
                                  <details><summary>Close</summary>
                                    <form action={closeDeadline} className="form">
                                      <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} />
                                      <input type="hidden" name="event" value={c.lead.event_id} /><input type="hidden" name="rule" value={c.lead.rule_id} />
                                      <label>Outcome<select name="outcome" required>{Object.entries(CLOSE_OUTCOME).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                                      <label>Evidence<input name="evidence" required maxLength={2000} placeholder="e.g. Notice CN-12 received 5 Dec" /></label>
                                      <div><button type="submit">Close clock</button></div>
                                    </form>
                                  </details>)}</>}</td>
                          </tr>);
                      })}</tbody></table></div>
                  )}
                </div>);
            })}
          {canEdit && (
            <details>
              <summary>Record an event</summary>
              <form action={recordEvent} className="form">
                <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} />
                <div className="grid2">
                  <label>Event<select name="event_key" required>{triggers.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}</select></label>
                  <label>Description<input name="description" required maxLength={500} placeholder="e.g. Engineer instruction EI-007" /></label>
                  <label>Scope<select name="scope">{Object.entries(SCOPE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label>Section or part (optional)<input name="scope_ref" maxLength={60} placeholder="e.g. Section A" /></label>
                  <label>Issued (Doha time)<input name="issued_at" type="datetime-local" /></label>
                  <label>Received (Doha time)<input name="received_at" type="datetime-local" /></label>
                  <label>Became aware (Doha time)<input name="awareness_at" type="datetime-local" /></label>
                  <label>Evidence<input name="evidence" maxLength={2000} placeholder="e.g. Transmittal T-0107" /></label>
                </div>
                <p className="muted" style={{ margin: 0 }}>Clocks run from receipt when recorded, otherwise from awareness, otherwise from issue.</p>
                <div><button type="submit">Record event</button></div>
              </form>
            </details>
          )}
        </Section>

        <Section id="authority" title="Authority and service register" status={`${(parties ?? []).length} appointment${(parties ?? []).length === 1 ? "" : "s"}`} open>
          {!(parties ?? []).length ? <p className="muted" style={{ margin: 0 }}>No appointments recorded.</p> : (
            <div className="scroll"><table>
              <thead><tr><th>Role</th><th>Powers and limits</th><th>Effective and received</th><th></th></tr></thead>
              <tbody>{(parties ?? []).map((p) => {
                const effective = active && !p.revoked_at && p.effective_from && p.received_by_employer_at && p.received_by_contractor_at;
                return (
                  <tr key={p.id}>
                    <td>{PARTY_ROLE[p.role] ?? p.role}<div>{p.name}</div>{p.user_id ? <div className="muted">{who(p.person)}</div> : null}</td>
                    <td>{p.powers || <span className="muted">Not recorded</span>}{p.limits ? <div className="muted">Limits: {p.limits}</div> : null}{p.source ? <div className="muted">Source: {p.source}</div> : null}</td>
                    <td>{p.effective_from ? `From ${date(p.effective_from)}` : <span className="manual">No effective date</span>}
                      <div className={p.received_by_employer_at ? undefined : "manual"}>Employer receipt: {p.received_by_employer_at ? dayTime(p.received_by_employer_at) : "not recorded"}</div>
                      <div className={p.received_by_contractor_at ? undefined : "manual"}>Contractor receipt: {p.received_by_contractor_at ? dayTime(p.received_by_contractor_at) : "not recorded"}</div>
                      {p.revoked_at ? <div className="overdue">Revoked {dayTime(p.revoked_at)}: {p.revocation_note}</div> : null}</td>
                    <td>{effective ? "Powers apply" : <span className="muted">No powers yet</span>}
                      {canApprove && !p.revoked_at && (
                        <details><summary>Record</summary>
                          {(!p.received_by_employer_at || !p.received_by_contractor_at) && (
                            <form action={recordReceipt} className="form">
                              <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} /><input type="hidden" name="party" value={p.id} />
                              <label>Received by<select name="side">{!p.received_by_employer_at && <option value="employer">Employer</option>}{!p.received_by_contractor_at && <option value="contractor">Contractor</option>}</select></label>
                              <label>When (Doha time)<input name="at" type="datetime-local" required /></label>
                              <div><button type="submit">Record receipt</button></div>
                            </form>)}
                          <form action={revokeParty} className="form">
                            <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} /><input type="hidden" name="party" value={p.id} />
                            <label>Revoked (Doha time)<input name="at" type="datetime-local" required /></label>
                            <label>Revocation reference<input name="note" required maxLength={2000} /></label>
                            <div><button type="submit">Record revocation</button></div>
                          </form>
                        </details>)}</td>
                  </tr>);
              })}</tbody></table></div>
          )}
          {canApprove && (
            <details>
              <summary>Add an appointment</summary>
              <form action={addParty} className="form">
                <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} />
                <div className="grid2">
                  <label>Role<select name="role" required>{Object.entries(PARTY_ROLE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label>Name or organisation<input name="name" required maxLength={200} /></label>
                  <label>Project member (optional)<select name="user_id"><option value="">None</option>{[...people.entries()].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label>Effective from<input name="effective_from" type="date" /></label>
                  <label>Powers<input name="powers" maxLength={4000} /></label>
                  <label>Limits<input name="limits" maxLength={4000} /></label>
                  <label>Source (letter, clause, PDF page)<input name="source" maxLength={500} /></label>
                </div>
                <div><button type="submit">Add appointment</button></div>
              </form>
            </details>
          )}
        </Section>

        <Section id="rules" title="Clause rules and periods" status={`${ruleList.length} rules · ${ruleList.filter((r) => candList.filter((c) => c.rule_id === r.id).length > 1).length} with conflicting periods`}>
          <div className="scroll"><table>
            <thead><tr><th>Clause</th><th>Action and trigger</th><th>Candidate periods</th><th>Decision</th></tr></thead>
            <tbody>{ruleList.map((r) => {
              const rc = candList.filter((c) => c.rule_id === r.id);
              const rd = decList.filter((d) => d.rule_id === r.id);
              const cur = rd[0];
              return (
                <tr key={r.id}>
                  <td>{r.clause}<div className="muted">{r.topic}</div><div className="muted">{CLOCK_TYPE[r.clock_type]}</div>{r.pdf_pages ? <div className="muted">PDF p. {r.pdf_pages}</div> : null}</td>
                  <td>{r.action}<div className="muted">{RESPONSIBLE[r.responsible]} · starts on {eventLabel(r.trigger_event).toLowerCase()}</div>
                    {r.deemed_outcome ? <div className="manual">Review alert: {r.deemed_outcome}</div> : null}{r.note ? <div className="muted">{r.note}</div> : null}</td>
                  <td>{rc.map((c) => <div key={c.id}>{period(c.duration, c.unit)} · <span className="muted">{c.source}</span></div>)}
                    {rc.length > 1 && !cur ? <div className="manual">Conflicting: Contracts review</div> : null}
                    {canApprove && !active && (
                      <details><summary>Add candidate</summary>
                        <form action={addCandidate} className="form">
                          <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} /><input type="hidden" name="rule" value={r.id} />
                          <div className="grid2">
                            <label>Period<input name="duration" type="number" min={1} required /></label>
                            <label>Unit<select name="unit">{Object.entries(UNIT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                          </div>
                          <label>Source (clause and PDF page)<input name="source" required maxLength={300} /></label>
                          <div><button type="submit">Add candidate</button></div>
                        </form>
                      </details>)}</td>
                  <td>{cur ? <>v{cur.version}: {period(rc.find((c) => c.id === cur.candidate_id)?.duration ?? 0, rc.find((c) => c.id === cur.candidate_id)?.unit ?? "")}
                      <div className="muted">{cur.signed_reference} · {who(cur.decider)} · {date(cur.decided_at)}</div>
                      {rd.length > 1 ? <div className="muted">{rd.length - 1} earlier version{rd.length > 2 ? "s" : ""} kept</div> : null}</>
                    : <span className="muted">Not decided</span>}
                    {canApprove && (
                      <details><summary>{cur ? "New version" : "Decide"}</summary>
                        <form action={decideRule} className="form">
                          <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} /><input type="hidden" name="rule" value={r.id} />
                          <label>Period that applies<select name="candidate" required>{rc.map((c) => <option key={c.id} value={c.id}>{period(c.duration, c.unit)} · {c.source}</option>)}</select></label>
                          <label>Signed reference<input name="signed_reference" required maxLength={300} placeholder="e.g. Contracts memo CM-01, signed" /></label>
                          <label>Note (optional)<input name="note" maxLength={2000} /></label>
                          <div><button type="submit">Record decision</button></div>
                        </form>
                      </details>)}</td>
                </tr>);
            })}</tbody></table></div>
          {canApprove && !active && (
            <details>
              <summary>Add a rule</summary>
              <form action={addRule} className="form">
                <input type="hidden" name="id" value={id} /><input type="hidden" name="contract" value={k.id} />
                <div className="grid2">
                  <label>Clause<input name="clause" required maxLength={60} placeholder="e.g. 13.3.1" /></label>
                  <label>Topic<input name="topic" maxLength={120} placeholder="e.g. Variations" /></label>
                  <label>Action<input name="action" required maxLength={300} /></label>
                  <label>Responsible<select name="responsible">{Object.entries(RESPONSIBLE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label>Starts on (event)<input name="trigger_event" required list="triggers" maxLength={60} placeholder="e.g. instruction received" /></label>
                  <label>Clock<select name="clock_type">{Object.entries(CLOCK_TYPE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label>Period<input name="duration" type="number" min={1} required /></label>
                  <label>Unit<select name="unit">{Object.entries(UNIT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label>Source of the period<input name="source" required maxLength={300} /></label>
                  <label>PDF pages<input name="pdf_pages" maxLength={60} /></label>
                  <label>Deemed outcome (review alert only)<input name="deemed_outcome" maxLength={300} /></label>
                  <label>Note<input name="note" maxLength={4000} /></label>
                </div>
                <datalist id="triggers">{triggers.map((t) => <option key={t} value={t} />)}</datalist>
                <div><button type="submit">Add rule</button></div>
              </form>
            </details>
          )}
        </Section>
      </div>
    </>
  );
}
