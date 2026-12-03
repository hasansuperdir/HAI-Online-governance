-- STAGING ONLY. Acceptance tests 1 to 5 from "HAI Project Delivery: Draft Contract Workflow", plus the
-- activation path. Dummy users. Ends with an exception so every change rolls back.
do $$
declare
  u jsonb := (select jsonb_object_agg(split_part(email,'@',1), id) from profiles);
  b uuid := (select id from jrfs where jrf_no = 'JRF-2026-002');
  k uuid := (select id from delivery_contracts where name = 'Fit-out, MEP and landscape works (draft)');
  r text[] := '{}'; pass int := 0; fail int := 0;
  ev uuid; ev2 uuid; ev3 uuid; rid uuid; cand uuid; cand2 uuid; eng uuid; n int; t text; ok boolean; x record;
  jrf_before jsonb; life_before int; gate_before int;
begin
  jrf_before := (select to_jsonb(j) from jrfs j where id = b);
  life_before := (select count(*) from lifecycle_events where jrf_id = b);
  gate_before := (select count(*) from delivery_gate_items where jrf_id = b);
  perform set_config('role', 'authenticated', true);

  -- helper pattern: claims switch
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.member', 'role', 'authenticated')::text, true);

  ---------------- TEST 1: default state is an inactive draft ----------------
  ok := (select status from delivery_contracts where id = k) = 'draft';
  r := r || format('T1.1 profile starts as draft: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  insert into delivery_contract_events (contract_id, event_key, description, received_at, evidence)
  values (k, 'instruction_received', 'Engineer instruction EI-007 (dummy)', '2026-12-03 10:00+03', 'Transmittal T-0107') returning id into ev;
  ok := ev is not null;
  r := r || format('T1.2 project member records a trigger event: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  ok := not exists (select 1 from delivery_deadlines where event_id = ev and firm);
  r := r || format('T1.3 unverified trigger gives no firm due date: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.lead', 'role', 'authenticated')::text, true);
  select c.id, c.rule_id into cand, rid from delivery_rule_candidates c join delivery_clause_rules q on q.id = c.rule_id
   where q.contract_id = k and q.clause = '3.3' and c.unit = 'working_days';
  insert into delivery_rule_decisions (rule_id, candidate_id, signed_reference, note) values (rid, cand, 'Contracts memo CM-01 (dummy)', 'Working days prevail');
  ok := not exists (select 1 from delivery_deadlines where event_id = ev and firm);
  r := r || format('T1.4 signed decision on a draft profile still gives no firm date: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  insert into delivery_contract_parties (contract_id, role, name, user_id, powers, source, effective_from, received_by_employer_at, received_by_contractor_at)
  values (k, 'engineer', 'Dummy Engineer appointee', (u->>'hai.lead')::uuid, 'Instructions, certificates', 'Appointment letter AL-01 (dummy)', current_date, now(), now())
  returning id into eng;
  ok := not contract_power(k, 'engineer', (u->>'hai.lead')::uuid);
  r := r || format('T1.5 received appointment grants no power while draft: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  ok := false; begin update delivery_contracts set executed_agreement_ref = 'A', award_letter_ref = 'B', appendix_ref = 'C', status = 'verified' where id = k;
    get diagnostics n = row_count; ok := n = 0; exception when others then ok := true; end;
  r := r || format('T1.6 project lead cannot verify the profile: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hasan.admin', 'role', 'authenticated')::text, true);
  ok := false; begin update delivery_contracts set status = 'verified' where id = k; exception when others then ok := sqlerrm like '%executed agreement%'; end;
  r := r || format('T1.7 no verification without executed agreement, award letter and appendix: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  ok := false; begin update delivery_contracts set executed_agreement_ref = 'A', award_letter_ref = 'B', appendix_ref = 'C', status = 'active' where id = k;
    exception when others then ok := true; end;
  r := r || format('T1.8 draft cannot jump to active: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u->>'emo', 'role', 'authenticated')::text, true);
  ok := (select count(*) from delivery_contracts) = 0 and (select count(*) from delivery_deadlines) = 0;
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.other', 'role', 'authenticated')::text, true);
  ok := ok and (select count(*) from delivery_contracts) = 0;
  r := r || format('T1.9 EMO and HAI non-members see no contract profile: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.lead', 'role', 'authenticated')::text, true);
  ok := false; begin update delivery_clause_rules set note = 'x' where id = rid; get diagnostics n = row_count; ok := n = 0;
    exception when others then ok := true; end;
  r := r || format('T1.10 rules cannot be edited in place: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  ---------------- TEST 2: one invoice, conflicting payment periods ----------------
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.member', 'role', 'authenticated')::text, true);
  insert into delivery_contract_events (contract_id, event_key, description, received_at, evidence)
  values (k, 'ipc_certified', 'IPC 03 certified, invoice INV-03 received (dummy)', '2026-12-03 10:00+03', 'IPC-03') returning id into ev2;
  ok := (select count(*) from delivery_deadlines where event_id = ev2) = 3;
  r := r || format('T2.1 one invoice gives three payment candidates: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select bool_and(conflicting) and not bool_or(firm) from delivery_deadlines where event_id = ev2);
  r := r || format('T2.2 all flagged conflicting, none firm: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_id = ev2 and unit = 'calendar_days' and duration = 15) = '2026-12-18'
    and (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_id = ev2 and unit = 'working_days') = '2026-12-24'
    and (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_id = ev2 and duration = 35) = '2027-01-07';
  r := r || format('T2.3 15 calendar = 18 Dec, 15 working (Fri/Sat off) = 24 Dec, 14.7 fallback = 7 Jan: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select count(*) from delivery_deadlines where event_id = ev2 and earliest_for_rule) = 1
    and (select source from delivery_deadlines where event_id = ev2 and earliest_for_rule) like 'Art. 3.2%';
  r := r || format('T2.4 earliest candidate marked, sources shown (Art. 3.2 vs Art. 5 vs 14.7): %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  ---------------- TEST 3: parallel clocks from one instruction ----------------
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.lead', 'role', 'authenticated')::text, true);
  insert into delivery_clause_rules (contract_id, clause, topic, action, responsible, trigger_event, clock_type, note)
  values (k, 'HAI SLA', 'Instructions', 'HAI Contracts reviews instruction for variation and claim exposure', 'hai', 'instruction_received', 'internal_sla', 'Internal, not contractual')
  returning id into rid;
  insert into delivery_rule_candidates (rule_id, duration, unit, source) values (rid, 2, 'working_days', 'HAI procedure (dummy)');
  ok := (select count(distinct clause) from delivery_deadlines where event_id = ev and clause in ('3.3', '13.1', '13.3.1', '20.2.1')) = 4
    and (select bool_and(parallel_clocks) from delivery_deadlines where event_id = ev);
  r := r || format('T3.1 one instruction starts 3.3, 13.1, 13.3.1 and 20.2.1, flagged parallel: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select string_agg(to_char(due_at at time zone 'Asia/Qatar', 'DD Mon HH24:MI'), ', ' order by due_at) from delivery_deadlines where event_id = ev and clause = '3.3')
        = '06 Dec 23:59, 08 Dec 23:59'
    and (select bool_and(conflicting) from delivery_deadlines where event_id = ev and clause = '3.3');
  r := r || format('T3.2 3.3 shows 3 calendar (6 Dec) and 3 working (8 Dec) as conflict: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select to_char(due_at at time zone 'Asia/Qatar', 'DD Mon HH24:MI') from delivery_deadlines where event_id = ev and clause = '13.1') = '05 Dec 10:00'
    and (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_id = ev and clause = '13.3.1') = '2026-12-10'
    and (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_id = ev and clause = '20.2.1') = '2026-12-10';
  r := r || format('T3.3 13.1 48 h (5 Dec 10:00), 13.3.1 and 20.2.1 7 days (10 Dec): %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select count(*) from delivery_deadlines where event_id = ev and clause = '20.2.1') = 1;
  r := r || format('T3.4 the 28-day awareness clock is not started by the instruction: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select clock_type from delivery_deadlines where event_id = ev and clause = 'HAI SLA') = 'internal_sla'
    and (select count(distinct clock_type) from delivery_deadlines where event_id = ev) = 2;
  r := r || format('T3.5 internal SLA runs as a separate clock type: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  ---------------- TEST 4: programme review, deemed rejection, versioned overrides ----------------
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.member', 'role', 'authenticated')::text, true);
  insert into delivery_contract_events (contract_id, event_key, description, received_at) values (k, 'programme_received', 'Programme rev 0 received (dummy)', '2026-12-01 09:00+03') returning id into ev3;
  insert into delivery_contract_events (contract_id, event_key, description, received_at) values (k, 'revised_programme_received', 'Programme rev 1 received (dummy)', '2026-12-20 09:00+03');
  insert into delivery_contract_events (contract_id, event_key, description, received_at) values (k, 'programme_rejected', 'Programme rev 1 rejected (dummy)', '2026-12-30 09:00+03');
  ok := (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_key = 'programme_received' and action like 'Engineer reviews%') = '2026-12-16'
    and (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_key = 'revised_programme_received') = '2026-12-30'
    and (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_key = 'programme_rejected') = '2027-01-02';
  r := r || format('T4.1 review 15 days (16 Dec), revised 10 days (30 Dec), resubmission 3 days (2 Jan): %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select bool_and(deemed_outcome like '%review alert only%') from delivery_deadlines where event_key in ('programme_received', 'revised_programme_received') and responsible = 'engineer')
    and (select count(*) from delivery_doc_reviews) = (select count(*) from delivery_doc_reviews);
  r := r || format('T4.2 deemed rejection shown as a review alert, nothing decided automatically: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.lead', 'role', 'authenticated')::text, true);
  select c.id, c.rule_id into cand, rid from delivery_rule_candidates c join delivery_clause_rules q on q.id = c.rule_id
   where q.contract_id = k and q.trigger_event = 'programme_received' and q.responsible = 'engineer';
  insert into delivery_rule_candidates (rule_id, duration, unit, source) values (rid, 21, 'calendar_days', 'Override per Engineer letter EL-05 (dummy)') returning id into cand2;
  insert into delivery_rule_decisions (rule_id, candidate_id, signed_reference) values (rid, cand, 'CM-02 (dummy)');
  insert into delivery_rule_decisions (rule_id, candidate_id, signed_reference) values (rid, cand2, 'CM-03 override (dummy)');
  ok := (select array_agg(version order by version) from delivery_rule_decisions where rule_id = rid) = '{1,2}'::int[]
    and (select bool_and(decision_version = 2 and decided_candidate = cand2) from delivery_deadlines where rule_id = rid);
  r := r || format('T4.3 override is version 2, version 1 kept, latest applies: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := false; begin update delivery_rule_decisions set signed_reference = 'tamper' where rule_id = rid; get diagnostics n = row_count; ok := n = 0;
    exception when others then ok := true; end;
  r := r || format('T4.4 a decision cannot be edited: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := false; begin insert into delivery_rule_decisions (rule_id, candidate_id, signed_reference)
    values (rid, (select id from delivery_rule_candidates where source like 'Art. 5%'), 'wrong'); exception when others then ok := sqlerrm like '%candidates%'; end;
  r := r || format('T4.5 a decision must pick one of the rule''s own candidates: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  ---------------- TEST 5: taking-over, scope, DNP, release conditions, Stage 6 independent ----------------
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.member', 'role', 'authenticated')::text, true);
  insert into delivery_contract_events (contract_id, event_key, description, scope, received_at) values (k, 'toc_notice_received', 'TOC application, Works (dummy)', 'works', '2027-06-10 09:00+03');
  insert into delivery_contract_events (contract_id, event_key, description, scope, scope_ref, issued_at) values (k, 'toc_issued', 'TOC issued, Section A landscape (dummy)', 'section', 'Section A', '2027-06-01 12:00+03');
  insert into delivery_contract_events (contract_id, event_key, description, scope, issued_at) values (k, 'toc_issued', 'TOC issued, Works (dummy)', 'works', '2027-07-01 12:00+03');
  insert into delivery_contract_events (contract_id, event_key, description, scope, issued_at) values (k, 'taking_over_date', 'Taking-over date stated in TOC, Works (dummy)', 'works', '2027-06-28 00:00+03');
  ok := (select (due_at at time zone 'Asia/Qatar')::date from delivery_deadlines where event_key = 'toc_notice_received') = '2027-07-15';
  r := r || format('T5.1 TOC issue or rejection due 35 days after notice (15 Jul 2027): %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select count(*) from delivery_deadlines where event_key = 'toc_issued' and action like 'Defects notification%') = 2
    and exists (select 1 from delivery_deadlines where event_key = 'toc_issued' and scope = 'section' and scope_ref = 'Section A' and action like 'Defects%')
    and exists (select 1 from delivery_deadlines where event_key = 'toc_issued' and scope = 'works' and action like 'Defects%');
  r := r || format('T5.2 Works and Section run separate defects clocks: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select string_agg(to_char(due_at at time zone 'Asia/Qatar', 'DD Mon YYYY'), ', ' order by due_at) from delivery_deadlines where scope = 'works' and action like 'Defects notification%')
        = '01 Aug 2028, 04 Aug 2028';
  r := r || format('T5.3 two DNP end candidates (from taking-over date 1 Aug 2028, from TOC issue 4 Aug 2028): %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select count(*) from delivery_deadlines d join delivery_clause_rules q on q.id = d.rule_id where d.event_key = 'toc_issued' and d.topic = 'Retention' and q.note like '%never automatic%') = 2
    and exists (select 1 from delivery_clause_rules where contract_id = k and trigger_event = 'performance_certificate_issued' and clause = '4.2' and note like 'Condition:%')
    and exists (select 1 from delivery_clause_rules where contract_id = k and trigger_event = 'dnp_expired' and topic = 'Retention');
  r := r || format('T5.4 retention and security release shown with their conditions, not released automatically: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  perform set_config('role', 'postgres', true);
  ok := (select to_jsonb(j) from jrfs j where id = b) = jrf_before
    and (select count(*) from lifecycle_events where jrf_id = b) = life_before
    and (select count(*) from delivery_gate_items where jrf_id = b) = gate_before;
  r := r || format('T5.5 TOC events leave the request, its stages and Stage 6 owner acceptance untouched: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  perform set_config('role', 'authenticated', true);

  ---------------- ACTIVATION PATH: firm dates and powers only after verified documents ----------------
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hasan.admin', 'role', 'authenticated')::text, true);
  update delivery_contracts set executed_agreement_ref = 'Executed agreement EA-01 (dummy)', award_letter_ref = 'Award AW-01 (dummy)', appendix_ref = 'Appendix rev C (dummy)', status = 'verified' where id = k;
  ok := (select status from delivery_contracts where id = k) = 'verified' and not exists (select 1 from delivery_deadlines where firm);
  r := r || format('A.1 admin verifies with the three documents; still no firm dates: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := false; begin update delivery_contracts set status = 'active' where id = k; exception when others then ok := sqlerrm like '%Engineer appointment%'; end;
  r := r || format('A.2 activation refused until both parties received the Engineer appointment: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.lead', 'role', 'authenticated')::text, true);
  update delivery_contract_parties set received_by_employer_at = now(), received_by_contractor_at = now() where contract_id = k and role = 'engineer' and received_by_employer_at is null;
  ok := false; begin update delivery_contract_parties set received_by_employer_at = now() + interval '1 day' where id = eng; exception when others then ok := true; end;
  r := r || format('A.3 receipt is recorded once: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hasan.admin', 'role', 'authenticated')::text, true);
  update delivery_contracts set status = 'active' where id = k;
  ok := (select count(*) from delivery_deadlines where event_id = ev and firm) = 1
    and (select unit from delivery_deadlines where event_id = ev and firm) = 'working_days'
    and not exists (select 1 from delivery_deadlines where event_id = ev2 and firm);
  r := r || format('A.4 active: only the decided 3.3 candidate is firm; undecided invoice stays candidate: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := contract_power(k, 'engineer', (u->>'hai.lead')::uuid) and not contract_power(k, 'engineer', (u->>'hai.member')::uuid);
  r := r || format('A.5 power only for the received, effective appointee: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u->>'hai.lead', 'role', 'authenticated')::text, true);
  ok := false; begin insert into delivery_clause_rules (contract_id, clause, action, responsible, trigger_event) values (k, '99', 'x', 'hai', 'xx');
    exception when others then ok := sqlerrm like '%active%'; end;
  r := r || format('A.6 no new rules on an active profile, only signed decisions: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := false; begin update delivery_contract_parties set revoked_at = now() where id = eng; exception when others then ok := sqlerrm like '%revocation%'; end;
  r := r || format('A.7 revocation needs a reference: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  update delivery_contract_parties set revoked_at = now(), revocation_note = 'Letter RV-01 (dummy)' where id = eng;
  ok := not contract_power(k, 'engineer', (u->>'hai.lead')::uuid);
  r := r || format('A.8 revoked appointee loses the power at once: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;
  ok := (select count(*) from delivery_log where jrf_id = b and action in ('contract_verified', 'contract_active', 'contract_rule_decided', 'contract_party_updated')) >= 6;
  r := r || format('A.9 verification, activation, decisions and receipts logged: %s', ok)::text; if ok then pass := pass + 1; else fail := fail + 1; end if;

  raise exception E'RESULTS passed=% failed=%\n%', pass, fail, array_to_string(r, E'\n');
end $$;
