-- Row level security: who sees and changes what.

alter table departments enable row level security;
alter table profiles enable row level security;
alter table user_roles enable row level security;
alter table delegations enable row level security;
alter table budget_codes enable row level security;
alter table jrfs enable row level security;
alter table jrf_events enable row level security;
alter table tasks enable row level security;
alter table sla_rules enable row level security;
alter table notifications enable row level security;
alter table riba_stages enable row level security;
alter table authority_items enable row level security;
alter table change_orders enable row level security;
alter table jrf_year_counter enable row level security;

-- reference data: everyone signed in reads, admin writes
create policy read_all on departments for select to authenticated using (true);
create policy admin_write on departments for all to authenticated
  using (has_role(auth.uid(), 'admin')) with check (has_role(auth.uid(), 'admin'));
create policy read_all on sla_rules for select to authenticated using (true);
create policy admin_write on sla_rules for all to authenticated
  using (has_role(auth.uid(), 'admin')) with check (has_role(auth.uid(), 'admin'));
create policy read_all on user_roles for select to authenticated using (true);
create policy admin_write on user_roles for all to authenticated
  using (has_role(auth.uid(), 'admin')) with check (has_role(auth.uid(), 'admin'));
create policy read_all on budget_codes for select to authenticated using (true);
create policy finance_write on budget_codes for all to authenticated
  using (has_role(auth.uid(), 'admin') or has_role(auth.uid(), 'finance'))
  with check (has_role(auth.uid(), 'admin') or has_role(auth.uid(), 'finance'));

-- people directory
create policy read_all on profiles for select to authenticated using (true);
create policy own_or_admin on profiles for update to authenticated
  using (id = auth.uid() or has_role(auth.uid(), 'admin'))
  with check (id = auth.uid() or has_role(auth.uid(), 'admin'));
create function profile_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not has_role(auth.uid(), 'admin') and (new.department_id is distinct from old.department_id
     or new.is_active is distinct from old.is_active or new.email is distinct from old.email) then
    raise exception 'Only an admin can change department, email or active status';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on profiles for each row execute function profile_guard();

-- delegation: you give your own authority, you can revoke it
create policy see_own on delegations for select to authenticated
  using (from_user = auth.uid() or to_user = auth.uid() or has_role(auth.uid(), 'admin'));
create policy give_own on delegations for insert to authenticated with check (from_user = auth.uid());
create policy revoke_own on delegations for update to authenticated
  using (from_user = auth.uid()) with check (from_user = auth.uid());

-- requests
create policy visible on jrfs for select to authenticated using (can_see_jrf(auth.uid(), jrfs));
create policy originate on jrfs for insert to authenticated
  with check (originator_id = auth.uid() and status = 'draft');
create policy holder_edits on jrfs for update to authenticated
  using (is_holder(auth.uid(), jrfs) and status not in ('suspended', 'emo_review', 'finance_review', 'emo_decision'))
  with check (is_holder(auth.uid(), jrfs) or current_setting('app.in_transition', true) = 'on');

create policy visible on jrf_events for select to authenticated
  using (exists (select 1 from jrfs j where j.id = jrf_id));
create policy visible on tasks for select to authenticated
  using (exists (select 1 from jrfs j where j.id = jrf_id));
create policy own on notifications for select to authenticated using (user_id = auth.uid());

-- project records: everyone who sees the request reads, HAI writes
create policy visible on riba_stages for select to authenticated
  using (exists (select 1 from jrfs j where j.id = jrf_id));
create policy hai_write on riba_stages for all to authenticated
  using (has_role(auth.uid(), 'hai')) with check (has_role(auth.uid(), 'hai'));
create policy visible on authority_items for select to authenticated
  using (exists (select 1 from jrfs j where j.id = jrf_id));
create policy hai_write on authority_items for all to authenticated
  using (has_role(auth.uid(), 'hai')) with check (has_role(auth.uid(), 'hai'));
create policy visible on change_orders for select to authenticated
  using (exists (select 1 from jrfs j where j.id = jrf_id));
create policy hai_write on change_orders for all to authenticated
  using (has_role(auth.uid(), 'hai')) with check (has_role(auth.uid(), 'hai'));

-- HAI may not record EMO's decision on a change order itself
create function co_guard() returns trigger language plpgsql as $$
begin
  if new.status in ('emo_approved', 'emo_rejected')
     and coalesce(current_setting('app.in_transition', true), '') <> 'on' then
    raise exception 'Only EMO decides a determined change order';
  end if;
  return new;
end $$;
create trigger change_orders_guard before insert or update on change_orders
  for each row execute function co_guard();

create function change_order_decide(p_co uuid, p_approve boolean, p_comment text)
returns co_status language plpgsql security definer set search_path = public as $$
declare c change_orders; uid uuid := auth.uid();
begin
  if not has_role(uid, 'emo') then raise exception 'Only EMO approves a determination'; end if;
  select * into c from change_orders where id = p_co for update;
  if c.status <> 'determined' then raise exception 'Only a determined change order can be decided'; end if;
  perform set_config('app.in_transition', 'on', true);
  update change_orders set status = case when p_approve then 'emo_approved'::co_status else 'emo_rejected'::co_status end,
         emo_comment = coalesce(p_comment, ''), decided_by = uid, decided_at = now()
   where id = p_co returning * into c;
  perform set_config('app.in_transition', 'off', true);
  insert into jrf_events (jrf_id, actor_id, action, comment)
  values (c.jrf_id, uid, case when p_approve then 'co_approved' else 'co_rejected' end, c.co_no || ': ' || coalesce(p_comment, ''));
  return c.status;
end $$;

-- ETA: the latest planned stage end, unless HAI set one by hand.
create view jrf_overview with (security_invoker = true) as
select j.id, j.jrf_no, j.project_code, j.project_name, j.title, j.priority, j.status,
       j.department_id, d.code as department_code, d.name as department_name,
       j.originator_id, j.current_riba_stage, j.created_at, j.updated_at,
       coalesce(j.eta_manual, (select max(planned_end) from riba_stages r where r.jrf_id = j.id)) as eta,
       j.eta_manual is not null as eta_is_manual,
       holder_kind(j.status) as holder,
       t.title as waiting_for, t.due_at as due_at,
       (select count(*) from change_orders c where c.jrf_id = j.id) as change_order_count
from jrfs j
join departments d on d.id = j.department_id
left join lateral (select title, due_at from tasks where jrf_id = j.id and completed_at is null
                   order by created_at desc limit 1) t on true;

-- My open tasks, including those I hold through a role, head duty or delegation.
create view my_tasks with (security_invoker = true) as
select t.*, j.jrf_no, j.project_code, j.title as jrf_title, j.priority
from tasks t join jrfs j on j.id = t.jrf_id
where t.completed_at is null and is_holder(auth.uid(), j);

grant usage on schema public to authenticated;
-- Grants name this app's tables only: the database may hold other apps' tables.
grant select, insert, update on departments, profiles, user_roles, delegations, budget_codes, jrfs,
  jrf_events, tasks, sla_rules, notifications, riba_stages, authority_items, change_orders, jrf_year_counter
  to authenticated;
grant delete on user_roles, riba_stages, authority_items to authenticated;
-- Supabase's default privileges also hand out delete and truncate; truncate ignores row level security.
revoke truncate on departments, profiles, user_roles, delegations, budget_codes, jrfs, jrf_events, tasks,
  sla_rules, notifications, riba_stages, authority_items, change_orders, jrf_year_counter from authenticated;
revoke delete on departments, profiles, delegations, budget_codes, jrfs, jrf_events, tasks,
  sla_rules, notifications, change_orders, jrf_year_counter from authenticated;
grant select on jrf_overview, my_tasks to authenticated;
revoke insert, update on jrf_events, tasks, notifications, jrf_year_counter from authenticated;
revoke all on departments, profiles, user_roles, delegations, budget_codes, jrfs, jrf_events, tasks,
  sla_rules, notifications, riba_stages, authority_items, change_orders, jrf_year_counter,
  jrf_overview, my_tasks from anon;
grant execute on function jrf_transition(uuid, text, text), change_order_decide(uuid, boolean, text) to authenticated;
revoke execute on function jrf_transition(uuid, text, text), change_order_decide(uuid, boolean, text) from anon, public;

-- New sign-ups get a profile row (admins invite users; there is no public sign-up page).
create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name) values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

-- Accounts that existed before this app was installed.
insert into profiles (id, email, full_name)
select id, email, coalesce(raw_user_meta_data ->> 'full_name', '') from auth.users where email is not null
on conflict (id) do nothing;
