-- HAI Project Delivery, part 4: stage review with evidence, and an issue-controlled handover package.
-- The accepting party (the department head, or their delegate) accepts or returns the exact package revision.

-- Stage review checklist. The project lead sets the required items; members record evidence.
create table delivery_gate_items (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references delivery_projects (jrf_id),
  stage int not null check (stage between 3 and 6),
  item text not null check (length(btrim(item)) between 1 and 200),
  required boolean not null default true,
  evidence_issue_id uuid references delivery_doc_issues (id),
  evidence_note text not null default '' check (length(evidence_note) <= 2000),
  met_by uuid references profiles (id),
  met_at timestamptz,
  created_by uuid references profiles (id),
  created_at timestamptz not null default now()
);
create index on delivery_gate_items (jrf_id, stage);

create function delivery_gate_item_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform assert_can_act();
  if tg_op = 'DELETE' then raise exception 'Checklist items cannot be deleted'; end if;
  if tg_op = 'INSERT' then
    if not delivery_can(auth.uid(), new.jrf_id, 'approve') then raise exception 'Only the project lead sets the stage review checklist'; end if;
    new.item := btrim(new.item);
    new.evidence_issue_id := null; new.evidence_note := ''; new.met_by := null; new.met_at := null;
    new.created_by := auth.uid(); new.created_at := now();
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (new.jrf_id, auth.uid(), 'gate_item_added', jsonb_build_object('stage', new.stage, 'item', new.item, 'required', new.required));
    return new;
  end if;
  -- The only change is recording the evidence, once.
  if not delivery_can(auth.uid(), new.jrf_id, 'edit') then raise exception 'Only project members can record evidence'; end if;
  if old.met_at is not null then raise exception 'Evidence for this item is already recorded'; end if;
  if (to_jsonb(new) - 'evidence_issue_id' - 'evidence_note' - 'met_by' - 'met_at') <> (to_jsonb(old) - 'evidence_issue_id' - 'evidence_note' - 'met_by' - 'met_at') then
    raise exception 'Only the evidence of a checklist item can be recorded';
  end if;
  if new.evidence_issue_id is null and length(btrim(new.evidence_note)) = 0 then
    raise exception 'Give the evidence: a formally issued document or a note';
  end if;
  if new.evidence_issue_id is not null and not exists (select 1 from delivery_doc_issues where id = new.evidence_issue_id and jrf_id = new.jrf_id) then
    raise exception 'The evidence document must be issued on this project';
  end if;
  new.met_by := auth.uid(); new.met_at := now();
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (new.jrf_id, auth.uid(), 'gate_item_met', jsonb_build_object('stage', new.stage, 'item', new.item, 'issue_id', new.evidence_issue_id));
  return new;
end $$;
create trigger delivery_gate_items_guard before insert or update or delete on delivery_gate_items for each row execute function delivery_gate_item_guard();
create trigger delivery_gate_items_no_truncate before truncate on delivery_gate_items for each statement execute function no_truncate();

-- Required checklist items still open for a stage.
create function delivery_gate_open(p_jrf uuid, p_stage int) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from delivery_gate_items where jrf_id = p_jrf and stage = p_stage and required and met_at is null;
$$;

-- A stage of a project with a workspace is completed only when its required items have evidence.
create function delivery_stage_gate() returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if new.kind = 'completed' and new.stage between 3 and 6 and exists (select 1 from delivery_projects where jrf_id = new.jrf_id) then
    n := delivery_gate_open(new.jrf_id, new.stage);
    if n > 0 then raise exception '% required stage review item(s) for Stage % have no evidence yet', n, new.stage; end if;
  end if;
  return new;
end $$;
create trigger lifecycle_events_delivery_gate before insert on lifecycle_events for each row execute function delivery_stage_gate();

-- Handover package: a numbered revision listing formally issued documents.
create table delivery_handover_packages (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references delivery_projects (jrf_id),
  revision int not null,
  note text not null default '' check (length(note) <= 2000),
  submitted_by uuid references profiles (id),
  submitted_at timestamptz not null default now(),
  decision text check (decision in ('accepted', 'returned')),
  decision_note text not null default '' check (length(decision_note) <= 4000),
  decided_by uuid references profiles (id),
  decided_on_behalf_of uuid references profiles (id),
  decided_at timestamptz,
  unique (jrf_id, revision)
);
create table delivery_handover_contents (
  package_id uuid not null references delivery_handover_packages (id),
  issue_id uuid not null references delivery_doc_issues (id),
  primary key (package_id, issue_id)
);

create function delivery_handover_locked() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('app.handover_submit', true), '') = 'on' then return new; end if;
  elsif tg_op = 'UPDATE' and tg_table_name = 'delivery_handover_packages'
        and coalesce(current_setting('app.handover_decision', true), '') = 'on' then
    if to_jsonb(old) ->> 'decision' is null
       and (to_jsonb(new) - 'decision' - 'decision_note' - 'decided_by' - 'decided_on_behalf_of' - 'decided_at')
         = (to_jsonb(old) - 'decision' - 'decision_note' - 'decided_by' - 'decided_on_behalf_of' - 'decided_at') then
      return new;
    end if;
  end if;
  raise exception 'A handover package is changed only by submitting a new revision';
end $$;
create trigger delivery_handover_packages_lock before insert or update or delete on delivery_handover_packages for each row execute function delivery_handover_locked();
create trigger delivery_handover_contents_lock before insert or update or delete on delivery_handover_contents for each row execute function delivery_handover_locked();
create trigger delivery_handover_packages_no_truncate before truncate on delivery_handover_packages for each statement execute function no_truncate();
create trigger delivery_handover_contents_no_truncate before truncate on delivery_handover_contents for each statement execute function no_truncate();

-- What still stops handover. Returns one line per problem; empty when ready.
create function delivery_handover_blockers(p_jrf uuid) returns setof text
language plpgsql stable security definer set search_path = public as $$
begin
  if not delivery_can(auth.uid(), p_jrf, 'view') then return; end if;
  return query
  select 'RIBA stage ' || handover_ready(p_jrf) || ' not completed or skipped with a reason' where handover_ready(p_jrf) is not null
  union all
  select delivery_gate_open(p_jrf, 6) || ' required Stage 6 review item(s) without evidence' where delivery_gate_open(p_jrf, 6) > 0
  union all
  select count(*) || ' open issue(s) or change(s) in the register' from delivery_items
   where jrf_id = p_jrf and status = 'open' and kind in ('issue', 'change') having count(*) > 0
  union all
  select 'A handover package revision is already waiting for a decision'
   where exists (select 1 from delivery_handover_packages where jrf_id = p_jrf and decision is null);
end $$;

-- HAI submits the package and hands over in one step. Only shared-JRF issues for handover or record can go in,
-- and only the current issue of each document (a superseded issue cannot be handed over).
create function delivery_submit_handover(p_jrf uuid, p_issues uuid[], p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid; rev int; blockers text; bad int;
begin
  perform assert_can_act();
  if not delivery_can(auth.uid(), p_jrf, 'approve') then raise exception 'Only the project lead submits the handover package'; end if;
  if (select status from jrfs where id = p_jrf) <> 'active' then raise exception 'Handover is possible only while the project is active'; end if;
  select string_agg(b, '; ') into blockers from delivery_handover_blockers(p_jrf) b;
  if blockers is not null then raise exception 'Not ready for handover: %', blockers; end if;
  if coalesce(array_length(p_issues, 1), 0) = 0 then raise exception 'Choose at least one issued document for the package'; end if;
  select count(*) into bad from unnest(p_issues) x(i)
   where not exists (select 1 from delivery_doc_issues di where di.id = x.i and di.jrf_id = p_jrf
                       and di.visibility = 'shared_jrf' and di.purpose in ('handover', 'record')
                       and di.revision_id = doc_latest_revision(di.document_id));
  if bad > 0 then raise exception 'Only current documents issued to the shared JRF for handover or as record can go in the package'; end if;
  perform 1 from delivery_projects where jrf_id = p_jrf for update;
  select coalesce(max(revision), 0) + 1 into rev from delivery_handover_packages where jrf_id = p_jrf;
  perform set_config('app.handover_submit', 'on', true);
  insert into delivery_handover_packages (jrf_id, revision, note, submitted_by) values (p_jrf, rev, btrim(coalesce(p_note, '')), auth.uid())
    returning id into pid;
  insert into delivery_handover_contents (package_id, issue_id) select distinct pid, i from unnest(p_issues) i;
  perform set_config('app.handover_submit', 'off', true);
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (p_jrf, auth.uid(), 'handover_submitted', jsonb_build_object('revision', rev, 'documents', cardinality(p_issues)));
  perform jrf_transition(p_jrf, 'handover', format('Handover package revision %s submitted from Project Delivery. %s', rev, btrim(coalesce(p_note, ''))));
  return pid;
end $$;

-- The accepting party decides on the exact revision, and the request moves on in the same step.
create function delivery_decide_handover(p_package uuid, p_decision text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare p delivery_handover_packages; j jrfs;
begin
  perform assert_can_act();
  select * into p from delivery_handover_packages where id = p_package for update;
  if not found then raise exception 'Package not found'; end if;
  select * into j from jrfs where id = p.jrf_id;
  if j.status <> 'handover_review' then raise exception 'This request is not waiting for a handover decision'; end if;
  if not is_holder(auth.uid(), j) then raise exception 'Only the department head (or their delegate) accepts or returns the handover'; end if;
  if p.decision is not null then raise exception 'Revision % already has a decision', p.revision; end if;
  if exists (select 1 from delivery_handover_packages where jrf_id = p.jrf_id and revision > p.revision) then
    raise exception 'A newer package revision exists';
  end if;
  if p_decision not in ('accepted', 'returned') then raise exception 'Choose accept or return'; end if;
  if p_decision = 'returned' and coalesce(btrim(p_note), '') = '' then raise exception 'Please write the reason'; end if;
  perform set_config('app.handover_decision', 'on', true);
  update delivery_handover_packages set decision = p_decision, decision_note = btrim(coalesce(p_note, '')),
         decided_by = auth.uid(), decided_on_behalf_of = delegator_for(auth.uid(), j), decided_at = now()
   where id = p_package;
  perform set_config('app.handover_decision', 'off', true);
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (p.jrf_id, auth.uid(), 'handover_' || p_decision, jsonb_build_object('revision', p.revision, 'note', p_note));
  perform jrf_transition(p.jrf_id, case when p_decision = 'accepted' then 'accept' else 'return' end,
    format('Handover package revision %s %s. %s', p.revision, p_decision, btrim(coalesce(p_note, ''))));
end $$;

-- Handover gate for the shared request. Projects with a workspace hand over only through a package,
-- and are accepted or returned only against the latest revision's decision.
create or replace function handover_gate() returns trigger language plpgsql set search_path = public as $$
declare missing text; ws boolean; latest delivery_handover_packages;
begin
  ws := exists (select 1 from delivery_projects where jrf_id = new.id);
  if ws and old.status = 'handover_review' then
    select * into latest from delivery_handover_packages where jrf_id = new.id order by revision desc limit 1;
  end if;
  if old.status = 'active' and new.status = 'handover_review' then
    missing := handover_ready(new.id);
    if missing is not null then
      raise exception 'Mark RIBA stage % as completed, or skipped with a reason, before handover', missing;
    end if;
    if ws and not exists (select 1 from delivery_handover_packages where jrf_id = new.id and decision is null) then
      raise exception 'Submit the handover package from Project Delivery';
    end if;
  end if;
  if ws and old.status = 'handover_review' and new.status = 'completed' and latest.decision is distinct from 'accepted' then
    raise exception 'Accept the handover package revision to complete the request';
  end if;
  if ws and old.status = 'handover_review' and new.status = 'active' and latest.decision is distinct from 'returned' then
    raise exception 'Return the handover package revision with a reason';
  end if;
  return new;
end $$;

alter table delivery_gate_items enable row level security;
alter table delivery_handover_packages enable row level security;
alter table delivery_handover_contents enable row level security;

create policy read on delivery_gate_items for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));
create policy add on delivery_gate_items for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'approve'));
create policy evidence on delivery_gate_items for update to authenticated
  using (delivery_can(auth.uid(), jrf_id, 'edit')) with check (delivery_can(auth.uid(), jrf_id, 'edit'));

-- The package is issue-controlled, so everyone who can see the request sees it.
create policy read on delivery_handover_packages for select to authenticated
  using (delivery_can(auth.uid(), jrf_id, 'view') or exists (select 1 from jrfs j where j.id = jrf_id));
create policy read on delivery_handover_contents for select to authenticated
  using (exists (select 1 from delivery_handover_packages p where p.id = package_id));

grant select, insert, update on delivery_gate_items to authenticated;
grant select on delivery_handover_packages, delivery_handover_contents to authenticated;
revoke all on delivery_gate_items, delivery_handover_packages, delivery_handover_contents from anon;
revoke execute on function delivery_gate_item_guard(), delivery_stage_gate(), delivery_handover_locked(), delivery_gate_open(uuid, int)
  from public, anon, authenticated;
revoke execute on function delivery_handover_blockers(uuid), delivery_submit_handover(uuid, uuid[], text),
  delivery_decide_handover(uuid, text, text) from public, anon;
grant execute on function delivery_handover_blockers(uuid), delivery_submit_handover(uuid, uuid[], text),
  delivery_decide_handover(uuid, text, text) to authenticated;
