-- STAGING ONLY. Draft contract profile for the project's fit-out, MEP and landscape works, from Hasan's
-- "HAI Project Delivery: Draft Contract Workflow" (3 Dec 2026). Inactive draft: no firm dates, no powers.
-- Runs as the dummy project lead on JRF-2026-002. Not a migration; never run on production.
do $$
declare
  id_of jsonb := (select jsonb_object_agg(split_part(email,'@',1), id) from profiles);
  b uuid := (select id from jrfs where jrf_no = 'JRF-2026-002');
  k uuid; rid uuid; r jsonb; c jsonb;
  rules jsonb := $j$[
   {"clause":"1.3","topic":"Notices","action":"Contractor responds to Engineer notice","resp":"contractor","ev":"engineer_notice_received","pages":"56-57","note":"Electronic deemed receipt next day subject to draft conditions; urgent timeframe may be set by Engineer.","c":[[3,"calendar_days","1.3 draft"]]},
   {"clause":"1.5","topic":"Discrepancy","action":"Contractor gives discrepancy notice, before affected work","resp":"contractor","ev":"discrepancy_aware","pages":"57-58","c":[[24,"hours","1.5 draft"]]},
   {"clause":"Art. 3.3","topic":"Performance security","action":"Contractor provides QAR 78,500 bond","resp":"contractor","ev":"commencement","pages":"13, 15","note":"Second candidate under 4.2 runs from Award issue.","c":[[7,"calendar_days","Art. 3.3: 7 days from commencement"]]},
   {"clause":"4.2","topic":"Performance security","action":"Contractor provides performance security","resp":"contractor","ev":"award_issued","pages":"73-75","note":"Conflicts with Art. 3.3 trigger; record both.","c":[[10,"calendar_days","4.2: 10 days from Award issue unless extended"]]},
   {"clause":"Art. 3.3, 18.1","topic":"Insurance","action":"Contractor gives CAR and third-party insurance evidence","resp":"contractor","ev":"commencement","pages":"13, 15, 140","c":[[7,"calendar_days","Art. 3.3: 7 days from commencement"]]},
   {"clause":"Art. 1, 8.3","topic":"Programme","action":"Contractor submits detailed programme","resp":"contractor","ev":"commencement","pages":"8, 10","note":"Art. 1 also mentions baseline approval at 7 days; reconcile sequence.","c":[[14,"calendar_days","Art. 1: 14 calendar days"],[7,"calendar_days","Art. 1: baseline approval 7 calendar days"]]},
   {"clause":"8.3","topic":"Programme","action":"Engineer reviews initial programme","resp":"engineer","ev":"programme_received","deemed":"Silence may be deemed rejection: review alert only","pages":"102-104","c":[[15,"calendar_days","8.3: 15 days from initial receipt"]]},
   {"clause":"8.3, 8.6","topic":"Programme","action":"Engineer reviews revised programme","resp":"engineer","ev":"revised_programme_received","deemed":"Silence beyond window treated as rejection: review alert only","pages":"102-107","c":[[10,"calendar_days","8.3: 10 days from receipt"]]},
   {"clause":"8.3","topic":"Programme","action":"Contractor resubmits programme","resp":"contractor","ev":"programme_rejected","pages":"102-104","c":[[3,"calendar_days","8.3: 3 days"]]},
   {"clause":"3.1","topic":"Submittals","action":"Engineer reviews general submittal","resp":"engineer","ev":"submittal_received","pages":"65","note":"3.1 wording allows extension up to 21 days; unit to confirm.","c":[[15,"working_days","3.1: 15 working days"],[21,"calendar_days","3.1: extension up to 21 days"]]},
   {"clause":"3.1","topic":"Submittals","action":"Contractor resubmits returned submittal","resp":"contractor","ev":"submittal_returned","pages":"65","c":[[3,"working_days","3.1: 3 working days"]]},
   {"clause":"4.28.1","topic":"Contractor documents","action":"Engineer reviews contractor documents after readiness notice","resp":"engineer","ev":"document_ready_notice","deemed":"Possible deemed rejection at 22 working days: review alert only","pages":"90-91","c":[[15,"working_days","4.28.1: 15 working days"],[15,"calendar_days","4.28.1 follow-up wording: 15 days"]]},
   {"clause":"1.9","topic":"Delayed drawings","action":"Engineer responds to qualifying notice","resp":"engineer","ev":"drawing_notice_received","pages":"59","c":[[21,"working_days","1.9: 21 working days"]]},
   {"clause":"3.3","topic":"Instructions","action":"Contractor objects that instruction is a variation","resp":"contractor","ev":"instruction_received","pages":"66-67","note":"Consecutive paragraphs give working and calendar days.","c":[[3,"working_days","3.3 para 1: 3 working days"],[3,"calendar_days","3.3 para 2: 3 calendar days"]]},
   {"clause":"13.1","topic":"Variations","action":"Contractor gives impediment notice (goods unavailable or HSE constraint)","resp":"contractor","ev":"instruction_received","pages":"121","c":[[48,"hours","13.1: 48 hours from instruction"]]},
   {"clause":"13.3.1","topic":"Variations","action":"Contractor submits time, scope and cost particulars","resp":"contractor","ev":"instruction_received","pages":"123-124","note":"Unless other period notified by Engineer.","c":[[7,"calendar_days","13.3.1: 7 days from receipt of instruction"]]},
   {"clause":"20.2.1","topic":"Claims","action":"Claim notice where 3.3 applies","resp":"contractor","ev":"instruction_received","pages":"142","c":[[7,"calendar_days","20.2.1: 7 days from relevant instruction"]]},
   {"clause":"20.2.1","topic":"Claims","action":"Claim notice from awareness","resp":"contractor","ev":"claim_event_aware","pages":"142","c":[[28,"calendar_days","20.2.1: 28 days from awareness"]]},
   {"clause":"13.3.2","topic":"Variations","action":"Contractor responds to variation proposal request","resp":"contractor","ev":"proposal_request_received","pages":"124-125","c":[[48,"hours","13.3.2: 48 hours"]]},
   {"clause":"20.2.2","topic":"Claims","action":"Engineer initial response to claim notice","resp":"engineer","ev":"claim_notice_received","pages":"142-144","c":[[28,"calendar_days","20.2.2: 28 days from notice receipt"]]},
   {"clause":"3.5","topic":"Determination","action":"Engineer agreement or determination","resp":"engineer","ev":"claim_submission_accepted","deemed":"Potential deemed rejection: escalate for review","pages":"67-69","c":[[28,"calendar_days","3.5: 28 days"]]},
   {"clause":"1.1.2.32","topic":"Disputes","action":"Notice of dissatisfaction","resp":"contractor","ev":"determination_received","pages":"54, 146-147","c":[[48,"hours","NOD definition: 48 hours"]]},
   {"clause":"14.6.1","topic":"Payment","action":"Engineer issues IPC","resp":"engineer","ev":"payment_application_satisfactory","pages":"129-130","c":[[28,"calendar_days","14.6.1: 28 days from satisfactory application"]]},
   {"clause":"Art. 3.2, Art. 5, 14.7","topic":"Payment","action":"Employer pays certified amount","resp":"finance","ev":"ipc_certified","pages":"12, 15, 130","note":"Trigger also needs receipt of certified statement plus invoice.","c":[[15,"calendar_days","Art. 3.2: 15 calendar days from certification"],[15,"working_days","Art. 5: 15 working days from certification"],[35,"calendar_days","14.7 fallback: interim 35 days if no Contract Data period"]]},
   {"clause":"10.1","topic":"Taking-over","action":"Engineer issues TOC or rejects with reasons","resp":"engineer","ev":"toc_notice_received","deemed":"Deemed issue wording: route for interpretation","pages":"109-113","c":[[35,"calendar_days","10.1: 35 days from notice receipt"]]},
   {"clause":"Art. 1, 11.9","topic":"Defects","action":"Defects notification period ends (from TOC issue)","resp":"engineer","ev":"toc_issued","pages":"6, 117-118","c":[[400,"calendar_days","DNP 400 days from TOC issue"]]},
   {"clause":"Art. 1, 11.9","topic":"Defects","action":"Defects notification period ends (from taking-over date in certificate)","resp":"engineer","ev":"taking_over_date","pages":"6, 117-118","c":[[400,"calendar_days","DNP 400 days from certified taking-over date"]]},
   {"clause":"11.11","topic":"Site clearance","action":"Employer may intervene if site not cleared","resp":"employer","ev":"toc_issued","pages":"118","c":[[5,"calendar_days","11.11: 5-day threshold after TOC issue"]]},
   {"clause":"14.10","topic":"Final account","action":"Contractor submits draft final statement","resp":"contractor","ev":"performance_certificate_issued","pages":"131-132","c":[[60,"calendar_days","Draft: 60 days from Performance Certificate"]]}
  ]$j$;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', id_of->>'hai.lead', 'role', 'authenticated')::text, true);
  insert into delivery_contracts (jrf_id, name, edition, basis, contract_sum)
  values (b, 'Fit-out, MEP and landscape works (draft)', 'FIDIC Red Book 1999 with errata, modified by draft Particular Conditions',
          'Lump-sum turnkey completion of existing works. Draft commencement 19 Apr 2026, agreement effective 20 Apr 2026, completion 20 Jun 2026, Contract Data 63 calendar days (62 or 63 depending on counting). Advance 40% (QAR 314,000). Delay damages QAR 1,000/day capped at QAR 78,500. Retention 5% at TOC and 5% after defects period. Warranties: lighting 5 y, waterproofing 10 y, anti-corrosion 5 y. Disputes: Qatar courts after internal escalation (no DAB). Clause 1.6 signing clock deleted.',
          785000) returning id into k;
  insert into delivery_contract_parties (contract_id, role, name, powers, limits, source) values
    (k, 'engineer', 'HAI / EPCM (to confirm)', 'Engineer role per agreement', 'Agreement describes broad assistant authority; 3.2 describes consultation/recommendation under 3.5 with Engineer confirmation. Resolve before assigning powers.', 'Art. 1(f), 1.1.2.13-15, 3.2; PDF pp. 6, 10, 52, 54, 66-68'),
    (k, 'supervision_consultant', 'FCG', 'Site supervision, inspections, witness tests', 'Written delegation and effective date to confirm', 'PDF pp. 10, 16'),
    (k, 'contractor', 'Contractor (per Award letter)', '', '', 'Award letter');
  for r in select * from jsonb_array_elements(rules) loop
    insert into delivery_clause_rules (contract_id, clause, topic, action, responsible, trigger_event, deemed_outcome, note, pdf_pages)
    values (k, r->>'clause', r->>'topic', r->>'action', r->>'resp', r->>'ev', coalesce(r->>'deemed', ''), coalesce(r->>'note', ''), r->>'pages')
    returning id into rid;
    for c in select * from jsonb_array_elements(r->'c') loop
      insert into delivery_rule_candidates (rule_id, duration, unit, source) values (rid, (c->>0)::int, c->>1, c->>2);
    end loop;
  end loop;
end $$;

-- Release conditions (added 3 Dec 2026 for acceptance test 5). Condition-based; page references to confirm against the PDF.
do $$
declare
  lead uuid := (select id from profiles where email = 'hai.lead@staging.test');
  k uuid := (select id from delivery_contracts where name = 'Fit-out, MEP and landscape works (draft)');
  rid uuid;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', lead, 'role', 'authenticated')::text, true);
  insert into delivery_clause_rules (contract_id, clause, topic, action, responsible, trigger_event, note, pdf_pages)
  values (k, '14.9', 'Retention', 'Certify release of first 5% retention (Works or Section)', 'engineer', 'toc_issued',
          'Condition: TOC issued for the Works or the Section; for a Section, release is pro rata. Release is a certificate, never automatic.', '')
  returning id into rid;
  insert into delivery_rule_candidates (rule_id, duration, unit, source) values (rid, 28, 'calendar_days', '14.6 certification cycle (draft; confirm)');
  insert into delivery_clause_rules (contract_id, clause, topic, action, responsible, trigger_event, note, pdf_pages)
  values (k, '14.9', 'Retention', 'Certify release of second 5% retention', 'engineer', 'dnp_expired',
          'Condition: defects notification period expired and outstanding work complete. Release is a certificate, never automatic.', '')
  returning id into rid;
  insert into delivery_rule_candidates (rule_id, duration, unit, source) values (rid, 28, 'calendar_days', '14.6 certification cycle (draft; confirm)');
  insert into delivery_clause_rules (contract_id, clause, topic, action, responsible, trigger_event, note, pdf_pages)
  values (k, '11.9', 'Defects', 'Engineer issues Performance Certificate', 'engineer', 'dnp_expired',
          'Condition: Contractor has supplied all documents and completed and tested all Works including remedying defects.', '117-118')
  returning id into rid;
  insert into delivery_rule_candidates (rule_id, duration, unit, source) values (rid, 28, 'calendar_days', '11.9: 28 days after the latest expiry date');
  insert into delivery_clause_rules (contract_id, clause, topic, action, responsible, trigger_event, note, pdf_pages)
  values (k, '4.2', 'Performance security', 'Employer returns performance security', 'employer', 'performance_certificate_issued',
          'Condition: Performance Certificate issued and copy received by Employer.', '73-75')
  returning id into rid;
  insert into delivery_rule_candidates (rule_id, duration, unit, source) values (rid, 21, 'calendar_days', '4.2: 21 days after receiving a copy of the Performance Certificate');
end $$;
