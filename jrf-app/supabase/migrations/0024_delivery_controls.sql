-- HAI Project Delivery, part 3: programme, progress, publishing to the shared JRF, and the
-- actions, risks, issues and changes register.
-- Working figures stay in the workspace. The shared JRF header reads only progress_reports, and for a
-- project with a workspace those are written only by "Publish update to JRF".

-- Programme milestones. The baseline date is fixed when the milestone is added; forecasts and actuals move.
create table delivery_milestones (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references delivery_projects (jrf_id),
  name text not null check (length(btrim(name)) between 1 and 120),
  baseline_date date not null,
  forecast_date date,
  actual_date date,
  created_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  updated_by uuid references profiles (id),
  updated_at timestamptz
);
create index on delivery_milestones (jrf_id, baseline_date);

create function delivery_milestone_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform assert_can_act();
  if tg_op = 'DELETE' then raise exception 'Milestones cannot be deleted. Record an actual date or a new forecast.'; end if;
  if tg_op = 'INSERT' then
    if not delivery_can(auth.uid(), new.jrf_id, 'approve') then raise exception 'Only the project lead adds milestones to the programme'; end if;
    new.name := btrim(new.name);
    new.created_by := auth.uid(); new.created_at := now(); new.updated_by := null; new.updated_at := null;
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (new.jrf_id, auth.uid(), 'milestone_added', jsonb_build_object('milestone', new.name, 'baseline', new.baseline_date, 'forecast', new.forecast_date));
    return new;
  end if;
  if not delivery_can(auth.uid(), new.jrf_id, 'edit') then raise exception 'Only project members can update milestones'; end if;
  if new.jrf_id <> old.jrf_id or new.name <> old.name or new.baseline_date <> old.baseline_date
     or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
    raise exception 'Only the forecast and actual dates of a milestone can change. A baseline change goes through change control.';
  end if;
  if new.actual_date is not null and new.actual_date > (now() at time zone 'Asia/Qatar')::date then
    raise exception 'An actual date cannot be in the future';
  end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (new.jrf_id, auth.uid(), 'milestone_updated', jsonb_build_object('milestone', new.name,
          'forecast_from', old.forecast_date, 'forecast_to', new.forecast_date, 'actual_from', old.actual_date, 'actual_to', new.actual_date));
  return new;
end $$;
create trigger delivery_milestones_guard before insert or update or delete on delivery_milestones for each row execute function delivery_milestone_guard();

-- Progress updates prepared in the workspace. Never edited; publishing stamps them once.
create table delivery_updates (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references delivery_projects (jrf_id),
  status_date date not null,
  pv numeric not null check (pv >= 0 and pv <> 'NaN'::numeric),
  ev numeric not null check (ev >= 0 and ev <> 'NaN'::numeric),
  ac numeric not null check (ac >= 0 and ac <> 'NaN'::numeric),
  etc_bottom_up numeric check (etc_bottom_up >= 0 and etc_bottom_up <> 'NaN'::numeric),
  forecast_finish date,
  evidence text not null check (length(btrim(evidence)) between 1 and 2000),
  prepared_by uuid references profiles (id),
  prepared_at timestamptz not null default now(),
  published_by uuid references profiles (id),
  published_at timestamptz,
  report_id uuid references progress_reports (id)
);
create index on delivery_updates (jrf_id, prepared_at desc);

create function delivery_update_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform assert_can_act();
    if not delivery_can(auth.uid(), new.jrf_id, 'edit') then raise exception 'Only project members can prepare progress updates'; end if;
    if new.status_date > (now() at time zone 'Asia/Qatar')::date then raise exception 'The status date cannot be in the future'; end if;
    new.prepared_by := auth.uid(); new.prepared_at := now();
    new.published_by := null; new.published_at := null; new.report_id := null;
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (new.jrf_id, auth.uid(), 'update_prepared', jsonb_build_object('update_id', new.id, 'status_date', new.status_date));
    return new;
  end if;
  if tg_op = 'UPDATE' and coalesce(current_setting('app.delivery_publish', true), '') = 'on'
     and old.published_at is null
     and (to_jsonb(new) - 'published_by' - 'published_at' - 'report_id') = (to_jsonb(old) - 'published_by' - 'published_at' - 'report_id') then
    return new;
  end if;
  raise exception 'Progress updates cannot be changed or deleted. Prepare a new update.';
end $$;
create trigger delivery_updates_guard before insert or update or delete on delivery_updates for each row execute function delivery_update_guard();
create trigger delivery_updates_no_truncate before truncate on delivery_updates for each statement execute function no_truncate();

-- For a project with a workspace, progress reaches the shared JRF only through publishing.
create function progress_from_delivery() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from delivery_projects where jrf_id = new.jrf_id)
     and coalesce(current_setting('app.delivery_publish', true), '') <> 'on' then
    raise exception 'Progress for this project is published from HAI Project Delivery';
  end if;
  return new;
end $$;
create trigger progress_reports_from_delivery before insert on progress_reports for each row execute function progress_from_delivery();

create function delivery_publish_update(p_update uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare u delivery_updates; st jrf_status; rid uuid;
begin
  perform assert_can_act();
  select * into u from delivery_updates where id = p_update for update;
  if not found then raise exception 'Update not found'; end if;
  if not delivery_can(auth.uid(), u.jrf_id, 'approve') then raise exception 'Only the project lead publishes updates to the JRF'; end if;
  if u.published_at is not null then raise exception 'This update was already published'; end if;
  select status into st from jrfs where id = u.jrf_id;
  if st not in ('active', 'emo_decision', 'handover_review') then
    raise exception 'Progress can be published only while the project is in delivery';
  end if;
  if exists (select 1 from delivery_updates x where x.jrf_id = u.jrf_id and x.published_at is not null and x.status_date > u.status_date) then
    raise exception 'A later status date is already published';
  end if;
  perform set_config('app.delivery_publish', 'on', true);
  insert into progress_reports (jrf_id, status_date, pv, ev, ac, etc_bottom_up, forecast_finish, evidence, entered_by)
  values (u.jrf_id, u.status_date, u.pv, u.ev, u.ac, u.etc_bottom_up, u.forecast_finish, u.evidence, auth.uid())
  returning id into rid;
  update delivery_updates set published_by = auth.uid(), published_at = now(), report_id = rid where id = p_update;
  perform set_config('app.delivery_publish', 'off', true);
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (u.jrf_id, auth.uid(), 'update_published', jsonb_build_object('update_id', u.id, 'report_id', rid, 'status_date', u.status_date,
          'pv', u.pv, 'ev', u.ev, 'ac', u.ac, 'etc', u.etc_bottom_up, 'forecast_finish', u.forecast_finish));
  return rid;
end $$;

-- Actions, risks, issues and changes. Changes record their effect on scope, programme and cost.
create table delivery_items (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references delivery_projects (jrf_id),
  ref text not null,
  kind text not null check (kind in ('action', 'risk', 'issue', 'change')),
  title text not null check (length(btrim(title)) between 1 and 200),
  detail text not null default '' check (length(detail) <= 4000),
  owner_id uuid references profiles (id),
  due_date date,
  likelihood int check (likelihood between 1 and 5),
  impact int check (impact between 1 and 5),
  scope_change boolean not null default false,
  days_impact int,
  cost_impact numeric check (cost_impact <> 'NaN'::numeric),
  change_order text not null default '' check (length(change_order) <= 40),
  status text not null default 'open' check (status in ('open', 'closed')),
  closure_note text not null default '' check (length(closure_note) <= 2000),
  created_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  closed_by uuid references profiles (id),
  closed_at timestamptz,
  unique (jrf_id, ref)
);

create function delivery_item_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare prefix text;
begin
  perform assert_can_act();
  if tg_op = 'DELETE' then raise exception 'Register entries cannot be deleted. Close them with a note.'; end if;
  if not delivery_can(auth.uid(), new.jrf_id, 'edit') then raise exception 'Only project members can change the register'; end if;
  if new.owner_id is not null and not exists (select 1 from delivery_members where jrf_id = new.jrf_id and user_id = new.owner_id) then
    raise exception 'The owner must be a member of the project';
  end if;
  if tg_op = 'INSERT' then
    perform 1 from delivery_projects where jrf_id = new.jrf_id for update;
    prefix := case new.kind when 'action' then 'A' when 'risk' then 'R' when 'issue' then 'I' else 'C' end;
    select prefix || '-' || lpad((count(*) + 1)::text, 3, '0') into new.ref from delivery_items where jrf_id = new.jrf_id and kind = new.kind;
    new.title := btrim(new.title);
    new.status := 'open'; new.closure_note := ''; new.closed_by := null; new.closed_at := null;
    new.created_by := auth.uid(); new.created_at := now();
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (new.jrf_id, auth.uid(), 'item_raised', jsonb_build_object('ref', new.ref, 'kind', new.kind, 'title', new.title));
    return new;
  end if;
  if new.jrf_id <> old.jrf_id or new.ref <> old.ref or new.kind <> old.kind or new.created_by is distinct from old.created_by
     or new.created_at <> old.created_at then
    raise exception 'The reference and type of a register entry cannot change';
  end if;
  if old.status = 'closed' then raise exception 'This entry is closed. Raise a new one if needed.'; end if;
  if new.status = 'closed' then
    if length(btrim(new.closure_note)) = 0 then raise exception 'A closure note is required'; end if;
    new.closed_by := auth.uid(); new.closed_at := now();
  end if;
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (new.jrf_id, auth.uid(), case when new.status = 'closed' then 'item_closed' else 'item_updated' end,
          jsonb_build_object('ref', new.ref, 'kind', new.kind, 'title', new.title, 'before', to_jsonb(old) - 'detail', 'after', to_jsonb(new) - 'detail'));
  return new;
end $$;
create trigger delivery_items_guard before insert or update or delete on delivery_items for each row execute function delivery_item_guard();
create trigger delivery_items_no_truncate before truncate on delivery_items for each statement execute function no_truncate();
create trigger delivery_milestones_no_truncate before truncate on delivery_milestones for each statement execute function no_truncate();

alter table delivery_milestones enable row level security;
alter table delivery_updates enable row level security;
alter table delivery_items enable row level security;

create policy read on delivery_milestones for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));
create policy add on delivery_milestones for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'approve'));
create policy move on delivery_milestones for update to authenticated
  using (delivery_can(auth.uid(), jrf_id, 'edit')) with check (delivery_can(auth.uid(), jrf_id, 'edit'));

create policy read on delivery_updates for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));
create policy prepare on delivery_updates for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'edit'));

create policy read on delivery_items for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));
create policy raise_item on delivery_items for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'edit'));
create policy update_item on delivery_items for update to authenticated
  using (delivery_can(auth.uid(), jrf_id, 'edit')) with check (delivery_can(auth.uid(), jrf_id, 'edit'));

grant select, insert, update on delivery_milestones, delivery_items to authenticated;
grant select, insert on delivery_updates to authenticated;
revoke all on delivery_milestones, delivery_updates, delivery_items from anon;
revoke execute on function delivery_milestone_guard(), delivery_update_guard(), progress_from_delivery(), delivery_item_guard()
  from public, anon, authenticated;
revoke execute on function delivery_publish_update(uuid) from public, anon;
grant execute on function delivery_publish_update(uuid) to authenticated;
