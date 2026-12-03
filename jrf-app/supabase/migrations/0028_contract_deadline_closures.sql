-- HAI Project Delivery, Part 5: closing a contract clock. A clock closes once, with evidence, by a project
-- member. Closing records what happened; it never marks a notice valid or issues anything.
create table delivery_deadline_closures (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references delivery_contract_events (id),
  rule_id uuid not null references delivery_clause_rules (id),
  outcome text not null check (outcome in ('done', 'not_applicable', 'superseded')),
  evidence text not null check (length(btrim(evidence)) between 1 and 2000),
  closed_by uuid references profiles (id),
  closed_at timestamptz not null default now(),
  unique (event_id, rule_id)
);

create function delivery_event_jrf(p_event uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select k.jrf_id from delivery_contract_events e join delivery_contracts k on k.id = e.contract_id where e.id = p_event $$;

create function delivery_closure_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare j uuid;
begin
  perform assert_can_act();
  if tg_op <> 'INSERT' then raise exception 'A closed clock cannot be changed or removed'; end if;
  if not exists (select 1 from delivery_contract_events e join delivery_clause_rules r on r.contract_id = e.contract_id and r.trigger_event = e.event_key
                  where e.id = new.event_id and r.id = new.rule_id) then
    raise exception 'That rule is not started by this event';
  end if;
  j := delivery_event_jrf(new.event_id);
  if not delivery_can(auth.uid(), j, 'edit') then raise exception 'Only project members close contract clocks'; end if;
  new.closed_by := auth.uid(); new.closed_at := now();
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (j, auth.uid(), 'contract_deadline_closed', jsonb_build_object('event_id', new.event_id, 'rule_id', new.rule_id, 'outcome', new.outcome));
  return new;
end $$;
create trigger delivery_deadline_closures_guard before insert or update or delete on delivery_deadline_closures for each row execute function delivery_closure_guard();
create trigger delivery_deadline_closures_no_truncate before truncate on delivery_deadline_closures for each statement execute function no_truncate();

alter table delivery_deadline_closures enable row level security;
create policy read on delivery_deadline_closures for select to authenticated using (delivery_can(auth.uid(), delivery_event_jrf(event_id), 'view'));
create policy add on delivery_deadline_closures for insert to authenticated with check (delivery_can(auth.uid(), delivery_event_jrf(event_id), 'edit'));
grant select, insert on delivery_deadline_closures to authenticated;
revoke all on delivery_deadline_closures from anon;
revoke execute on function delivery_closure_guard() from public, anon, authenticated;
revoke execute on function delivery_event_jrf(uuid) from public, anon;
grant execute on function delivery_event_jrf(uuid) to authenticated;
