-- HAI Project Delivery, part 5: contract profiles, authority, clause rules and the deadline engine.
-- A contract profile starts as an inactive draft. Until the executed agreement, approved appendix and award
-- letter are verified and the profile is activated, nothing produces a firm due date and no party gains powers.
-- Candidate periods are stored with their source; conflicting candidates are shown side by side for Contracts
-- review. Deemed outcomes are review alerts only. Nothing is ever approved, certified or validated automatically.

create table delivery_contracts (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references delivery_projects (jrf_id),
  name text not null check (length(btrim(name)) between 1 and 200),
  edition text not null default '' check (length(edition) <= 200),
  basis text not null default '' check (length(basis) <= 4000),
  contract_sum numeric check (contract_sum >= 0 and contract_sum <> 'NaN'::numeric),
  status text not null default 'draft' check (status in ('draft', 'verified', 'active')),
  executed_agreement_ref text not null default '',
  award_letter_ref text not null default '',
  appendix_ref text not null default '',
  verified_by uuid references profiles (id),
  verified_at timestamptz,
  activated_by uuid references profiles (id),
  activated_at timestamptz,
  created_by uuid references profiles (id),
  created_at timestamptz not null default now()
);
create index on delivery_contracts (jrf_id);

-- Named parties and delegated authority, with limits, effective dates, receipt by both parties and revocation.
create table delivery_contract_parties (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references delivery_contracts (id),
  role text not null check (role in ('employer', 'engineer', 'engineer_assistant', 'employer_representative',
                                     'design_consultant', 'supervision_consultant', 'contractor', 'contractor_representative')),
  name text not null check (length(btrim(name)) between 1 and 200),
  user_id uuid references profiles (id),
  powers text not null default '' check (length(powers) <= 4000),
  limits text not null default '' check (length(limits) <= 4000),
  source text not null default '' check (length(source) <= 500),
  effective_from date,
  received_by_employer_at timestamptz,
  received_by_contractor_at timestamptz,
  revoked_at timestamptz,
  revocation_note text not null default '',
  created_by uuid references profiles (id),
  created_at timestamptz not null default now()
);

-- Clause rules. trigger_event names the event that starts the clock. clock_type keeps contractual deadlines,
-- consultant obligations, HAI internal SLAs and statutory deadlines apart.
create table delivery_clause_rules (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references delivery_contracts (id),
  clause text not null check (length(btrim(clause)) between 1 and 60),
  topic text not null default '' check (length(topic) <= 120),
  action text not null check (length(btrim(action)) between 1 and 300),
  responsible text not null check (responsible in ('contractor', 'engineer', 'employer', 'design_consultant', 'supervision_consultant', 'hai', 'finance')),
  trigger_event text not null check (trigger_event ~ '^[a-z0-9_]{2,60}$'),
  clock_type text not null default 'contractual' check (clock_type in ('contractual', 'consultant', 'internal_sla', 'statutory')),
  deemed_outcome text not null default '' check (length(deemed_outcome) <= 300),
  note text not null default '' check (length(note) <= 4000),
  pdf_pages text not null default '' check (length(pdf_pages) <= 60),
  created_by uuid references profiles (id),
  created_at timestamptz not null default now()
);
create index on delivery_clause_rules (contract_id, trigger_event);

create table delivery_rule_candidates (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references delivery_clause_rules (id),
  duration int not null check (duration > 0),
  unit text not null check (unit in ('hours', 'calendar_days', 'working_days')),
  source text not null check (length(btrim(source)) between 1 and 300),
  created_by uuid references profiles (id),
  created_at timestamptz not null default now()
);

-- A signed decision makes one candidate the operative period. Each decision is a new version; earlier ones stay.
create table delivery_rule_decisions (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references delivery_clause_rules (id),
  version int not null,
  candidate_id uuid not null references delivery_rule_candidates (id),
  signed_reference text not null check (length(btrim(signed_reference)) between 1 and 300),
  note text not null default '' check (length(note) <= 2000),
  decided_by uuid references profiles (id),
  decided_at timestamptz not null default now(),
  unique (rule_id, version)
);

-- Events that start clocks, with issue and receipt kept separate. Scope distinguishes Works, Section or part.
create table delivery_contract_events (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references delivery_contracts (id),
  event_key text not null check (event_key ~ '^[a-z0-9_]{2,60}$'),
  description text not null check (length(btrim(description)) between 1 and 500),
  scope text not null default 'works' check (scope in ('works', 'section', 'part')),
  scope_ref text not null default '' check (length(scope_ref) <= 60),
  issued_at timestamptz,
  received_at timestamptz,
  awareness_at timestamptz,
  evidence text not null default '' check (length(evidence) <= 2000),
  recorded_by uuid references profiles (id),
  recorded_at timestamptz not null default now(),
  check (issued_at is not null or received_at is not null or awareness_at is not null)
);
create index on delivery_contract_events (contract_id, event_key);

-- Guards: project lead (or module admin) maintains the profile while it is a draft. Records are append-only;
-- the only later changes are verification and activation (module admin), and revoking a party.
create function delivery_contract_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform assert_can_act();
  if tg_op = 'DELETE' then raise exception 'Contract records cannot be deleted'; end if;
  if tg_op = 'INSERT' then
    if not delivery_can(auth.uid(), new.jrf_id, 'approve') then raise exception 'Only the project lead sets up contract profiles'; end if;
    new.status := 'draft'; new.verified_by := null; new.verified_at := null; new.activated_by := null; new.activated_at := null;
    new.created_by := auth.uid(); new.created_at := now();
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (new.jrf_id, auth.uid(), 'contract_created', jsonb_build_object('contract', new.name));
    return new;
  end if;
  if (to_jsonb(new) - 'status' - 'executed_agreement_ref' - 'award_letter_ref' - 'appendix_ref' - 'verified_by' - 'verified_at' - 'activated_by' - 'activated_at')
     <> (to_jsonb(old) - 'status' - 'executed_agreement_ref' - 'award_letter_ref' - 'appendix_ref' - 'verified_by' - 'verified_at' - 'activated_by' - 'activated_at') then
    raise exception 'A contract profile is changed by verification or activation only';
  end if;
  if not is_delivery_admin(auth.uid()) then raise exception 'Only a module administrator verifies or activates a contract profile'; end if;
  if old.status = 'draft' and new.status = 'verified' then
    if length(btrim(new.executed_agreement_ref)) = 0 or length(btrim(new.award_letter_ref)) = 0 or length(btrim(new.appendix_ref)) = 0 then
      raise exception 'Record the executed agreement, the award letter and the approved appendix before verifying';
    end if;
    new.verified_by := auth.uid(); new.verified_at := now();
  elsif old.status = 'verified' and new.status = 'active' then
    if new.executed_agreement_ref <> old.executed_agreement_ref or new.award_letter_ref <> old.award_letter_ref or new.appendix_ref <> old.appendix_ref then
      raise exception 'Verified references cannot change on activation';
    end if;
    if exists (select 1 from delivery_contract_parties where contract_id = new.id and role = 'engineer' and revoked_at is null
               and (received_by_employer_at is null or received_by_contractor_at is null)) then
      raise exception 'Record receipt of the Engineer appointment by both parties before activation';
    end if;
    new.activated_by := auth.uid(); new.activated_at := now();
  else
    raise exception 'A contract profile moves draft to verified to active, one step at a time';
  end if;
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (new.jrf_id, auth.uid(), 'contract_' || new.status, jsonb_build_object('contract', new.name));
  return new;
end $$;
create trigger delivery_contracts_guard before insert or update or delete on delivery_contracts for each row execute function delivery_contract_guard();

create function delivery_contract_child_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare c delivery_contracts; cid uuid;
begin
  perform assert_can_act();
  if tg_op = 'DELETE' then raise exception 'Contract records cannot be deleted'; end if;
  -- Read fields through jsonb: the tables differ, and a missing field would raise.
  if tg_table_name in ('delivery_rule_candidates', 'delivery_rule_decisions') then
    select contract_id into cid from delivery_clause_rules where id = (to_jsonb(new) ->> 'rule_id')::uuid;
  else
    cid := (to_jsonb(new) ->> 'contract_id')::uuid;
  end if;
  select * into c from delivery_contracts where id = cid;
  if not found then raise exception 'Contract not found'; end if;
  if tg_table_name = 'delivery_contract_events' then
    if not delivery_can(auth.uid(), c.jrf_id, 'edit') then raise exception 'Only project members record contract events'; end if;
    new.recorded_by := auth.uid(); new.recorded_at := now();
    return new;
  end if;
  if not delivery_can(auth.uid(), c.jrf_id, 'approve') then raise exception 'Only the project lead maintains the contract profile'; end if;
  if tg_table_name = 'delivery_contract_parties' and tg_op = 'UPDATE' then
    -- Receipt and revocation are recorded once; nothing else changes.
    if (to_jsonb(new) - 'received_by_employer_at' - 'received_by_contractor_at' - 'revoked_at' - 'revocation_note')
       <> (to_jsonb(old) - 'received_by_employer_at' - 'received_by_contractor_at' - 'revoked_at' - 'revocation_note')
       or (old.received_by_employer_at is not null and new.received_by_employer_at is distinct from old.received_by_employer_at)
       or (old.received_by_contractor_at is not null and new.received_by_contractor_at is distinct from old.received_by_contractor_at)
       or old.revoked_at is not null then
      raise exception 'Only receipt or revocation of an appointment can be recorded, once each';
    end if;
    if new.revoked_at is not null and length(btrim(new.revocation_note)) = 0 then raise exception 'Give the revocation reference'; end if;
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (c.jrf_id, auth.uid(), 'contract_party_updated', jsonb_build_object('contract', c.name, 'party', new.name, 'role', new.role));
    return new;
  end if;
  if tg_op = 'UPDATE' then raise exception 'Contract rules are versioned: add a candidate or a new decision instead'; end if;
  if tg_table_name in ('delivery_clause_rules', 'delivery_rule_candidates') and c.status = 'active' then
    raise exception 'The profile is active. Changes go through a signed decision on the rule.';
  end if;
  if tg_table_name = 'delivery_rule_decisions' then
    if not exists (select 1 from delivery_rule_candidates where id = new.candidate_id and rule_id = new.rule_id) then
      raise exception 'The chosen period must be one of the rule''s candidates';
    end if;
    perform 1 from delivery_clause_rules where id = new.rule_id for update;
    select coalesce(max(version), 0) + 1 into new.version from delivery_rule_decisions where rule_id = new.rule_id;
    new.decided_by := auth.uid(); new.decided_at := now();
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (c.jrf_id, auth.uid(), 'contract_rule_decided', jsonb_build_object('contract', c.name, 'rule_id', new.rule_id, 'version', new.version, 'reference', new.signed_reference));
    return new;
  end if;
  new.created_by := auth.uid(); new.created_at := now();
  return new;
end $$;
create trigger delivery_contract_parties_guard before insert or update or delete on delivery_contract_parties for each row execute function delivery_contract_child_guard();
create trigger delivery_clause_rules_guard before insert or update or delete on delivery_clause_rules for each row execute function delivery_contract_child_guard();
create trigger delivery_rule_candidates_guard before insert or update or delete on delivery_rule_candidates for each row execute function delivery_contract_child_guard();
create trigger delivery_rule_decisions_guard before insert or update or delete on delivery_rule_decisions for each row execute function delivery_contract_child_guard();
create trigger delivery_contract_events_guard before insert or update or delete on delivery_contract_events for each row execute function delivery_contract_child_guard();
create trigger delivery_contract_events_no_truncate before truncate on delivery_contract_events for each statement execute function no_truncate();
create trigger delivery_rule_decisions_no_truncate before truncate on delivery_rule_decisions for each statement execute function no_truncate();

-- Working days: Qatar weekend is Friday and Saturday. Public holidays are not loaded yet, so a working-day
-- result is always shown with that caveat.
create function add_working_days(p_from timestamptz, p_days int) returns timestamptz
language plpgsql immutable set search_path = public as $$
declare d date := (p_from at time zone 'Asia/Qatar')::date; n int := 0;
begin
  while n < p_days loop
    d := d + 1;
    if extract(isodow from d) not in (5, 6) then n := n + 1; end if;
  end loop;
  return (d + time '23:59') at time zone 'Asia/Qatar';
end $$;

create function contract_due(p_from timestamptz, p_duration int, p_unit text) returns timestamptz
language sql immutable set search_path = public as $$
  select case p_unit
    when 'hours' then p_from + make_interval(hours => p_duration)
    when 'calendar_days' then (((p_from at time zone 'Asia/Qatar')::date + p_duration) + time '23:59') at time zone 'Asia/Qatar'
    when 'working_days' then add_working_days(p_from, p_duration) end;
$$;

-- Every candidate deadline for every recorded event. firm is true only when the profile is active, the rule has
-- a signed decision, and this row is the decided candidate. Everything else is a candidate for review.
create view delivery_deadlines with (security_invoker = true) as
with dec as (
  select distinct on (rule_id) rule_id, candidate_id, version, signed_reference from delivery_rule_decisions order by rule_id, version desc
), rows as (
  select e.id as event_id, e.contract_id, e.event_key, e.description as event_description, e.scope, e.scope_ref,
         e.issued_at, e.received_at, e.awareness_at,
         r.id as rule_id, r.clause, r.topic, r.action, r.responsible, r.clock_type, r.deemed_outcome, r.pdf_pages,
         c.id as candidate_id, c.duration, c.unit, c.source,
         coalesce(e.received_at, e.awareness_at, e.issued_at) as starts_at,
         case when e.received_at is not null then 'receipt' when e.awareness_at is not null then 'awareness' else 'issue' end as starts_from,
         contract_due(coalesce(e.received_at, e.awareness_at, e.issued_at), c.duration, c.unit) as due_at,
         dec.candidate_id as decided_candidate, dec.version as decision_version, dec.signed_reference,
         k.status as contract_status
    from delivery_contract_events e
    join delivery_contracts k on k.id = e.contract_id
    join delivery_clause_rules r on r.contract_id = e.contract_id and r.trigger_event = e.event_key
    join delivery_rule_candidates c on c.rule_id = r.id
    left join dec on dec.rule_id = r.id
)
select rows.*,
       (contract_status = 'active' and decided_candidate is not null and decided_candidate = candidate_id) as firm,
       (select count(*) from delivery_rule_candidates x where x.rule_id = rows.rule_id) > 1 as conflicting,
       due_at = min(due_at) over (partition by event_id, rule_id) as earliest_for_rule,
       (select count(distinct r2.clause) from delivery_clause_rules r2 where r2.contract_id = rows.contract_id and r2.trigger_event = rows.event_key) > 1 as parallel_clocks
  from rows;

-- Contractual powers apply only once the profile is active and the appointment is effective, received and not revoked.
create function contract_power(p_contract uuid, p_role text, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from delivery_contracts k join delivery_contract_parties p on p.contract_id = k.id
                  where k.id = p_contract and k.status = 'active' and p.role = p_role and p.user_id = p_user
                    and p.revoked_at is null and p.effective_from is not null and p.effective_from <= current_date
                    and p.received_by_employer_at is not null and p.received_by_contractor_at is not null);
$$;

alter table delivery_contracts enable row level security;
alter table delivery_contract_parties enable row level security;
alter table delivery_clause_rules enable row level security;
alter table delivery_rule_candidates enable row level security;
alter table delivery_rule_decisions enable row level security;
alter table delivery_contract_events enable row level security;

create function delivery_contract_jrf(p_contract uuid) returns uuid
language sql stable security definer set search_path = public as $$ select jrf_id from delivery_contracts where id = p_contract $$;
create function delivery_rule_jrf(p_rule uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select k.jrf_id from delivery_clause_rules r join delivery_contracts k on k.id = r.contract_id where r.id = p_rule $$;

create policy read on delivery_contracts for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));
create policy add on delivery_contracts for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'approve'));
create policy verify on delivery_contracts for update to authenticated using (is_delivery_admin(auth.uid())) with check (is_delivery_admin(auth.uid()));

create policy read on delivery_contract_parties for select to authenticated using (delivery_can(auth.uid(), delivery_contract_jrf(contract_id), 'view'));
create policy add on delivery_contract_parties for insert to authenticated with check (delivery_can(auth.uid(), delivery_contract_jrf(contract_id), 'approve'));
create policy receipt on delivery_contract_parties for update to authenticated
  using (delivery_can(auth.uid(), delivery_contract_jrf(contract_id), 'approve')) with check (delivery_can(auth.uid(), delivery_contract_jrf(contract_id), 'approve'));

create policy read on delivery_clause_rules for select to authenticated using (delivery_can(auth.uid(), delivery_contract_jrf(contract_id), 'view'));
create policy add on delivery_clause_rules for insert to authenticated with check (delivery_can(auth.uid(), delivery_contract_jrf(contract_id), 'approve'));
create policy read on delivery_rule_candidates for select to authenticated using (delivery_can(auth.uid(), delivery_rule_jrf(rule_id), 'view'));
create policy add on delivery_rule_candidates for insert to authenticated with check (delivery_can(auth.uid(), delivery_rule_jrf(rule_id), 'approve'));
create policy read on delivery_rule_decisions for select to authenticated using (delivery_can(auth.uid(), delivery_rule_jrf(rule_id), 'view'));
create policy add on delivery_rule_decisions for insert to authenticated with check (delivery_can(auth.uid(), delivery_rule_jrf(rule_id), 'approve'));
create policy read on delivery_contract_events for select to authenticated using (delivery_can(auth.uid(), delivery_contract_jrf(contract_id), 'view'));
create policy add on delivery_contract_events for insert to authenticated with check (delivery_can(auth.uid(), delivery_contract_jrf(contract_id), 'edit'));

grant select, insert, update on delivery_contracts, delivery_contract_parties to authenticated;
grant select, insert on delivery_clause_rules, delivery_rule_candidates, delivery_rule_decisions, delivery_contract_events to authenticated;
grant select on delivery_deadlines to authenticated;
revoke all on delivery_contracts, delivery_contract_parties, delivery_clause_rules, delivery_rule_candidates, delivery_rule_decisions,
  delivery_contract_events from anon;
revoke execute on function delivery_contract_guard(), delivery_contract_child_guard() from public, anon, authenticated;
revoke execute on function contract_power(uuid, text, uuid), delivery_contract_jrf(uuid), delivery_rule_jrf(uuid),
  add_working_days(timestamptz, int), contract_due(timestamptz, int, text) from public, anon;
grant execute on function contract_power(uuid, text, uuid), delivery_contract_jrf(uuid), delivery_rule_jrf(uuid),
  add_working_days(timestamptz, int), contract_due(timestamptz, int, text) to authenticated;
