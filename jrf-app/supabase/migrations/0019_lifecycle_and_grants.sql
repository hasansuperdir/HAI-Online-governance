-- Codex consolidated brief, 3 Dec 2026.

-- P0: explicit grants, so a clean install does not depend on Supabase's default function grants.
-- These helpers only read the caller's own account state and raise or return; they grant nothing.
grant execute on function assert_can_act() to authenticated;
grant execute on function can_act() to authenticated;
grant execute on function can_see_costs(uuid, uuid) to authenticated;
grant execute on function project_metrics(uuid) to authenticated;
grant execute on function approve_baseline(uuid) to authenticated;
grant execute on function admin_save_person(uuid, text, text, uuid, boolean, app_role[]) to authenticated;
grant execute on function jrf_transition(uuid, text, text) to authenticated;

-- RIBA and HAI lifecycle, stages 0 to 8. Stage 8 (end of life) is HAI's extension.
alter table jrfs drop constraint if exists jrfs_current_riba_stage_check;
alter table jrfs add constraint jrfs_current_riba_stage_check check (current_riba_stage between 0 and 8);
alter table riba_stages drop constraint if exists riba_stages_stage_check;
alter table riba_stages add constraint riba_stages_stage_check check (stage between 0 and 8);

-- Every stage record is permanent: entered, skipped (with reason) or completed, with owner, date and evidence.
create table if not exists lifecycle_events (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references jrfs(id),
  stage int not null check (stage between 3 and 8),
  kind text not null check (kind in ('entered', 'skipped', 'completed')),
  occurred_on date not null,
  owner text not null check (btrim(owner) <> ''),
  reason text not null default '',
  disposition text not null default '',
  evidence text not null default '',
  actor_id uuid not null default auth.uid() references profiles(id),
  created_at timestamptz not null default now(),
  check (kind <> 'skipped' or btrim(reason) <> ''),
  check (stage <> 8 or kind = 'skipped' or (btrim(disposition) <> '' and btrim(evidence) <> ''))
);
create index if not exists lifecycle_events_jrf on lifecycle_events (jrf_id, created_at);
alter table lifecycle_events enable row level security;
revoke all on lifecycle_events from anon, authenticated;
grant select, insert on lifecycle_events to authenticated;
create policy visible on lifecycle_events for select to authenticated
  using (exists (select 1 from jrfs j where j.id = jrf_id));
-- Stages 3 to 5: HAI while the project runs. Stages 7 and 8: HAI or the department head after completion.
create policy record_stage on lifecycle_events for insert to authenticated with check (
  can_act() and actor_id = auth.uid() and exists (
    select 1 from jrfs j where j.id = jrf_id and (
      (stage between 3 and 5 and j.status in ('active', 'emo_decision') and has_role(auth.uid(), 'hai'))
      or (stage in (7, 8) and j.status = 'completed' and (has_role(auth.uid(), 'hai') or is_head_of(auth.uid(), j.department_id))))));
create trigger lifecycle_events_append_only before update or delete on lifecycle_events
  for each row execute function controls_append_only();
create trigger lifecycle_events_no_truncate before truncate on lifecycle_events for each statement execute function no_truncate();

-- The stage shown for a request, derived from the workflow and the recorded stage events.
-- 0: raised, department preparation, Legal. 1: issued to EMO, awaiting decision. 2: EMO approved
-- (Finance still to approve if unbudgeted). 3 to 5: as HAI records. 6: handover, complete on acceptance.
-- 7 and 8: recorded after completion; the request stays completed.
create or replace function lifecycle_stage(j jrfs) returns int
language sql stable security definer set search_path = public as $$
  with s as (select case when j.status = 'suspended' then j.status_before_suspend else j.status end st),
  rec as (select max(stage) filter (where stage between 3 and 5) d, max(stage) filter (where stage in (7, 8)) o
            from lifecycle_events where jrf_id = j.id)
  select case
    when s.st in ('draft', 'head_review', 'returned_to_originator', 'head_preparing', 'returned_to_head', 'legal_review', 'withdrawn', 'rejected') then 0
    when s.st = 'emo_review' then 1
    when s.st in ('finance_review', 'hai_review', 'closed_covered', 'not_feasible') then 2
    when s.st in ('active', 'emo_decision') then greatest(2, coalesce(rec.d, 2))
    when s.st = 'handover_review' then 6
    when s.st = 'completed' then coalesce(rec.o, 6)
    when s.st = 'cancelled' then greatest(coalesce(rec.d, 0), 0)
    else null end
  from s, rec;
$$;
grant execute on function lifecycle_stage(jrfs) to authenticated;

-- The overview reads the derived stage instead of the manual column.
create or replace view jrf_overview with (security_invoker = true) as
 SELECT j.id, j.jrf_no, j.project_code, j.project_name, j.title, j.priority, j.status, j.department_id,
    d.code AS department_code, d.name AS department_name, j.originator_id,
    lifecycle_stage(j) AS current_riba_stage,
    j.created_at, j.updated_at,
    COALESCE(j.eta_manual, (SELECT max(r.planned_end) FROM riba_stages r WHERE r.jrf_id = j.id)) AS eta,
    (j.eta_manual IS NOT NULL) AS eta_is_manual,
    holder_kind(j.status) AS holder, t.title AS waiting_for, t.due_at,
    (SELECT count(*) FROM change_orders c WHERE c.jrf_id = j.id) AS change_order_count
   FROM jrfs j
     JOIN departments d ON d.id = j.department_id
     LEFT JOIN LATERAL (SELECT tasks.title, tasks.due_at FROM tasks
          WHERE tasks.jrf_id = j.id AND tasks.completed_at IS NULL ORDER BY tasks.created_at DESC LIMIT 1) t ON true;

-- Handover gate: stages 3 to 5 must each be recorded as entered, completed or skipped with a reason.
create or replace function handover_ready(p_jrf uuid) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(s::text, ', ' order by s)
    from generate_series(3, 5) s
   where not exists (select 1 from lifecycle_events e where e.jrf_id = p_jrf and e.stage = s);
$$;
grant execute on function handover_ready(uuid) to authenticated;

create or replace function handover_gate() returns trigger language plpgsql set search_path = public as $$
declare missing text;
begin
  if old.status = 'active' and new.status = 'handover_review' then
    missing := handover_ready(new.id);
    if missing is not null then
      raise exception 'Record RIBA stage % (entered, completed or skipped with a reason) before handover', missing;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists jrfs_handover_gate on jrfs;
create trigger jrfs_handover_gate before update on jrfs for each row execute function handover_gate();

-- Progress reports belong to the baseline version they were measured against.
alter table progress_reports add column if not exists baseline_id uuid references project_baselines(id);
create or replace function report_baseline() returns trigger language plpgsql security definer set search_path = public as $$
begin
  select id into new.baseline_id from project_baselines
   where jrf_id = new.jrf_id and approved_at is not null order by version desc limit 1;
  if new.baseline_id is null then raise exception 'EMO must approve a baseline before progress can be reported'; end if;
  return new;
end $$;
drop trigger if exists progress_reports_baseline on progress_reports;
create trigger progress_reports_baseline before insert on progress_reports for each row execute function report_baseline();

-- Metrics: use the BAC of the baseline each report was measured against; actual finish once completed.
drop function if exists project_metrics(uuid);
create function project_metrics(p_jrf uuid)
returns table (
  can_see boolean, requested numeric, target_date date,
  baseline_version int, bac numeric, baseline_start date, baseline_finish date, pending_version int,
  status_date date, pv numeric, ev numeric, ac numeric,
  spi numeric, cpi numeric, sv numeric, cv numeric,
  eac numeric, eac_method text, etc numeric, vac numeric,
  forecast_finish date, actual_finish date, finish_delta_days int, stale boolean, report_version int
) language sql stable security invoker set search_path = public as $$
  with j as (select * from jrfs where id = p_jrf),
  lb as (select * from project_baselines where jrf_id = p_jrf and approved_at is not null order by version desc limit 1),
  pend as (select max(version) v from project_baselines where jrf_id = p_jrf and approved_at is null
             and version > coalesce((select version from lb), 0)),
  r as (select * from progress_reports where jrf_id = p_jrf order by status_date desc, entered_at desc limit 1),
  rb as (select b.* from project_baselines b join r on r.baseline_id = b.id),
  fin as (select (max(e.created_at) at time zone 'Asia/Qatar')::date d from jrf_events e, j
           where e.jrf_id = p_jrf and e.to_status = 'completed' and j.status = 'completed'),
  m as (
    select coalesce(rb.version, lb.version) version, coalesce(rb.bac, lb.bac) bac, lb.baseline_start, lb.baseline_finish,
           r.status_date, r.pv, r.ev, r.ac, r.etc_bottom_up, r.forecast_finish, rb.version rv,
           case when r.pv > 0 then r.ev / r.pv end spi,
           case when r.ac > 0 then r.ev / r.ac end cpi
      from (select 1) one left join lb on true left join r on true left join rb on true
  ),
  e as (
    select m.*,
      case when m.status_date is null then null
           when m.etc_bottom_up is not null then m.ac + m.etc_bottom_up
           when m.cpi > 0 then m.bac / m.cpi end eac,
      case when m.status_date is null then null
           when m.etc_bottom_up is not null then 'AC + HAI forecast ETC'
           when m.cpi > 0 then 'BAC / CPI' end method
      from m
  )
  select can_see_costs(auth.uid(), p_jrf),
         (select case when budget_mode = 'budgeted' then budget_amount else estimated_cost end from j),
         (select target_completion from j),
         e.version, e.bac, e.baseline_start, e.baseline_finish, (select v from pend),
         e.status_date, e.pv, e.ev, e.ac, e.spi, e.cpi,
         case when e.status_date is not null then e.ev - e.pv end,
         case when e.status_date is not null then e.ev - e.ac end,
         e.eac, e.method,
         case when e.eac is not null then e.eac - e.ac end,
         case when e.eac is not null then e.bac - e.eac end,
         e.forecast_finish, (select d from fin),
         case when e.baseline_finish is null then null
              when (select d from fin) is not null then (select d from fin) - e.baseline_finish
              when e.forecast_finish is not null then e.forecast_finish - e.baseline_finish end,
         e.status_date is not null and e.status_date < (now() at time zone 'Asia/Qatar')::date - 35
         and (select status from j) not in ('completed', 'cancelled'),
         e.rv
    from e;
$$;
revoke execute on function project_metrics(uuid) from public, anon;
grant execute on function project_metrics(uuid) to authenticated;
