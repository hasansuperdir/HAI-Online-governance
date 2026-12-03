-- HAI Project Delivery, part 1: access and workspace.
-- A delivery workspace belongs to one JRF (same id). Only HAI staff who are module administrators
-- or members of that project can see it. Nothing here changes the shared JRF records.

create type delivery_role as enum ('project_lead', 'discipline_lead', 'team_member', 'doc_controller');

-- Module administrators assign members and manage module settings. The app admin is always one.
create table delivery_admins (
  user_id uuid primary key references profiles (id),
  added_by uuid references profiles (id),
  added_at timestamptz not null default now()
);

create table delivery_projects (
  jrf_id uuid primary key references jrfs (id),
  lead_id uuid references profiles (id),
  opened_by uuid references profiles (id),
  opened_at timestamptz not null default now()
);

create table delivery_members (
  jrf_id uuid not null references delivery_projects (jrf_id),
  user_id uuid not null references profiles (id),
  role delivery_role not null,
  discipline text not null default '' check (length(discipline) <= 60),
  added_by uuid references profiles (id),
  added_at timestamptz not null default now(),
  primary key (jrf_id, user_id, role)
);

-- Append-only log of everything done in the workspace.
create table delivery_log (
  id bigint generated always as identity primary key,
  jrf_id uuid not null references delivery_projects (jrf_id),
  actor_id uuid references profiles (id),
  action text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create trigger delivery_log_append_only before update or delete on delivery_log
  for each row execute function controls_append_only();
create trigger delivery_log_no_truncate before truncate on delivery_log
  for each statement execute function no_truncate();

create function is_delivery_admin(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles where user_id = uid and role = 'admin')
      or exists (select 1 from delivery_admins a join profiles p on p.id = a.user_id where a.user_id = uid and p.is_active);
$$;

-- What a person may do on one project. Base roles only (no delegation) and an active account.
-- view: see the workspace. edit: work on records. review: record review outcomes.
-- issue: formal issue and publishing. approve: stage gates within delegated authority. manage: members.
create function delivery_can(uid uuid, p_jrf uuid, perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select uid is not null
     and exists (select 1 from profiles where id = uid and is_active)
     and exists (select 1 from delivery_projects where jrf_id = p_jrf)
     and (
       is_delivery_admin(uid)
       or (exists (select 1 from user_roles where user_id = uid and role = 'hai')
           and exists (select 1 from delivery_members m where m.jrf_id = p_jrf and m.user_id = uid and (
             perm = 'view'
             or (perm = 'edit')
             or (perm = 'review' and m.role in ('project_lead', 'discipline_lead', 'doc_controller'))
             or (perm = 'issue' and m.role in ('project_lead', 'doc_controller'))
             or (perm = 'approve' and m.role = 'project_lead')
             or (perm = 'manage' and m.role = 'project_lead')))));
$$;


create function delivery_member_log() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (new.jrf_id, auth.uid(), 'member_added', jsonb_build_object('user_id', new.user_id, 'role', new.role, 'discipline', new.discipline));
    return new;
  end if;
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (old.jrf_id, auth.uid(), 'member_removed', jsonb_build_object('user_id', old.user_id, 'role', old.role));
  return old;
end $$;
create trigger delivery_members_log after insert or delete on delivery_members for each row execute function delivery_member_log();

-- The workspace opens when HAI accepts the request for delivery (hai_review -> active).
-- An existing-LPO closure (closed_covered) never opens one.
create function delivery_open() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'hai_review' and new.status = 'active' then
    insert into delivery_projects (jrf_id, lead_id, opened_by) values (new.id, auth.uid(), auth.uid())
      on conflict do nothing;
    if auth.uid() is not null and exists (select 1 from user_roles where user_id = auth.uid() and role = 'hai') then
      insert into delivery_members (jrf_id, user_id, role, added_by) values (new.id, auth.uid(), 'project_lead', auth.uid())
        on conflict do nothing;
    end if;
    insert into delivery_log (jrf_id, actor_id, action) values (new.id, auth.uid(), 'workspace_opened');
  end if;
  return new;
end $$;
create trigger jrfs_delivery_open after update on jrfs for each row execute function delivery_open();

-- Members must hold the HAI role; external parties get no access by default.
-- The person accepting the request becomes the first lead.
create function delivery_member_check() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from user_roles where user_id = new.user_id and role = 'hai') then
    raise exception 'Only HAI staff can be project members';
  end if;
  if not (delivery_can(auth.uid(), new.jrf_id, 'manage')
          or (new.role = 'project_lead' and not exists (select 1 from delivery_members where jrf_id = new.jrf_id)
              and new.user_id = auth.uid())) then
    raise exception 'Only a module administrator or the project lead can change members';
  end if;
  new.added_by := coalesce(auth.uid(), new.added_by);
  return new;
end $$;
create trigger delivery_members_check before insert on delivery_members for each row execute function delivery_member_check();

-- Lead changes are made by a module administrator or the current lead.
create function delivery_project_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.jrf_id <> old.jrf_id or new.opened_by is distinct from old.opened_by or new.opened_at <> old.opened_at then
    raise exception 'Workspace identity cannot change';
  end if;
  if new.lead_id is distinct from old.lead_id then
    if not delivery_can(auth.uid(), new.jrf_id, 'manage') then raise exception 'Only a module administrator or the project lead can change the lead'; end if;
    if new.lead_id is not null and not exists (select 1 from user_roles where user_id = new.lead_id and role = 'hai') then
      raise exception 'The lead must be HAI staff';
    end if;
    insert into delivery_log (jrf_id, actor_id, action, detail)
    values (new.jrf_id, auth.uid(), 'lead_changed', jsonb_build_object('from', old.lead_id, 'to', new.lead_id));
  end if;
  return new;
end $$;
create trigger delivery_projects_guard before update on delivery_projects for each row execute function delivery_project_guard();
create trigger delivery_projects_no_delete before delete on delivery_projects for each row execute function controls_append_only();

-- Row security: nothing is readable without delivery_can.
alter table delivery_admins enable row level security;
alter table delivery_projects enable row level security;
alter table delivery_members enable row level security;
alter table delivery_log enable row level security;

create policy read on delivery_admins for select to authenticated using (is_delivery_admin(auth.uid()));
create policy manage on delivery_admins for all to authenticated
  using (has_role(auth.uid(), 'admin') and can_act()) with check (has_role(auth.uid(), 'admin') and can_act());

create policy read on delivery_projects for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));
create policy set_lead on delivery_projects for update to authenticated
  using (delivery_can(auth.uid(), jrf_id, 'manage') and can_act()) with check (delivery_can(auth.uid(), jrf_id, 'manage'));

create policy read on delivery_members for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));
create policy add on delivery_members for insert to authenticated with check (can_act());
create policy remove on delivery_members for delete to authenticated using (delivery_can(auth.uid(), jrf_id, 'manage') and can_act());

create policy read on delivery_log for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));

grant select, insert, update, delete on delivery_admins to authenticated;
grant select, update on delivery_projects to authenticated;
grant select, insert, delete on delivery_members to authenticated;
grant select on delivery_log to authenticated;
revoke all on delivery_admins, delivery_projects, delivery_members, delivery_log from anon;
grant execute on function is_delivery_admin(uuid), delivery_can(uuid, uuid, text) to authenticated;
revoke execute on function is_delivery_admin(uuid), delivery_can(uuid, uuid, text) from public, anon;

-- Project register: one row per workspace the viewer may see.
create view delivery_register with (security_invoker = true) as
select p.jrf_id, o.jrf_no, o.project_code, coalesce(o.project_name, o.title) as project_name,
       o.department_id, o.department_name, p.lead_id, l.full_name as lead_name,
       o.current_riba_stage, o.status, o.eta, o.waiting_for, o.due_at, o.holder,
       (select r.forecast_finish from progress_reports r where r.jrf_id = p.jrf_id order by r.status_date desc, r.entered_at desc limit 1) as forecast_finish,
       o.updated_at
  from delivery_projects p
  join jrf_overview o on o.id = p.jrf_id
  left join profiles l on l.id = p.lead_id;
grant select on delivery_register to authenticated;

-- Existing requests already accepted for delivery get a workspace; the lead is whoever accepted.
insert into delivery_projects (jrf_id, lead_id, opened_by, opened_at)
select j.id, e.actor_id, e.actor_id, e.created_at
  from jrfs j
  join lateral (select actor_id, created_at from jrf_events
                 where jrf_id = j.id and from_status = 'hai_review' and to_status = 'active'
                 order by id limit 1) e on true
on conflict do nothing;
alter table delivery_members disable trigger delivery_members_check;
insert into delivery_members (jrf_id, user_id, role, added_by)
select p.jrf_id, p.lead_id, 'project_lead', p.lead_id from delivery_projects p
 where p.lead_id is not null and exists (select 1 from user_roles where user_id = p.lead_id and role = 'hai')
on conflict do nothing;
alter table delivery_members enable trigger delivery_members_check;
