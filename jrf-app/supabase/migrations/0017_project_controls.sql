-- DTL-02 and the sticky header: approved cost and programme baseline, dated progress reports,
-- and earned value metrics computed in the database.

-- Who may see detailed cost figures: HAI, EMO, Finance, admin, and the head of the requesting department.
create or replace function can_see_costs(uid uuid, p_jrf uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role(uid, 'hai') or has_role(uid, 'emo') or has_role(uid, 'finance') or has_role(uid, 'admin')
      or exists (select 1 from jrfs j where j.id = p_jrf and is_head_of(uid, j.department_id));
$$;
revoke execute on function can_see_costs(uuid, uuid) from public, anon;
grant execute on function can_see_costs(uuid, uuid) to authenticated;

-- Baselines are versioned. HAI proposes; EMO approves. A new version is the only way to change one.
create table if not exists project_baselines (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references jrfs(id),
  version int not null,
  bac numeric not null check (bac > 0 and bac <> 'NaN'::numeric),
  baseline_start date not null,
  baseline_finish date not null,
  reason text not null check (btrim(reason) <> ''),
  entered_by uuid not null default auth.uid() references profiles(id),
  entered_at timestamptz not null default now(),
  approved_by uuid references profiles(id),
  approved_at timestamptz,
  unique (jrf_id, version),
  check (baseline_finish >= baseline_start)
);

-- Progress reports are append-only. A correction is a newer report for the same status date.
create table if not exists progress_reports (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references jrfs(id),
  status_date date not null,
  pv numeric not null check (pv >= 0 and pv <> 'NaN'::numeric),
  ev numeric not null check (ev >= 0 and ev <> 'NaN'::numeric),
  ac numeric not null check (ac >= 0 and ac <> 'NaN'::numeric),
  etc_bottom_up numeric check (etc_bottom_up >= 0 and etc_bottom_up <> 'NaN'::numeric),
  forecast_finish date,
  evidence text not null check (btrim(evidence) <> ''),
  entered_by uuid not null default auth.uid() references profiles(id),
  entered_at timestamptz not null default now()
);
create index if not exists progress_reports_jrf on progress_reports (jrf_id, status_date desc, entered_at desc);

alter table project_baselines enable row level security;
alter table progress_reports enable row level security;
revoke all on project_baselines, progress_reports from anon, authenticated;
grant select, insert on project_baselines, progress_reports to authenticated;

create policy cost_viewers on project_baselines for select to authenticated using (can_see_costs(auth.uid(), jrf_id));
create policy cost_viewers on progress_reports for select to authenticated using (can_see_costs(auth.uid(), jrf_id));
create policy hai_enters on project_baselines for insert to authenticated with check (
  has_role(auth.uid(), 'hai') and can_act() and entered_by = auth.uid() and approved_by is null and approved_at is null
  and exists (select 1 from jrfs j where j.id = jrf_id and j.status in ('hai_review', 'active', 'emo_decision')));
create policy hai_enters on progress_reports for insert to authenticated with check (
  has_role(auth.uid(), 'hai') and can_act() and entered_by = auth.uid()
  and exists (select 1 from jrfs j where j.id = jrf_id and j.status in ('active', 'emo_decision', 'handover_review')));

-- Rows never change, except EMO's approval stamp, which only approve_baseline() can set.
create or replace function controls_append_only() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'project_baselines'
     and coalesce(current_setting('app.approving', true), '') = 'on'
     and (to_jsonb(new) - 'approved_by' - 'approved_at') = (to_jsonb(old) - 'approved_by' - 'approved_at') then
    return new;
  end if;
  raise exception 'Project control records cannot be changed or deleted. Enter a new version or report.';
end $$;
create trigger project_baselines_append_only before update or delete on project_baselines
  for each row execute function controls_append_only();
create trigger progress_reports_append_only before update or delete on progress_reports
  for each row execute function controls_append_only();
create trigger project_baselines_no_truncate before truncate on project_baselines for each statement execute function no_truncate();
create trigger progress_reports_no_truncate before truncate on progress_reports for each statement execute function no_truncate();

-- Version numbers are assigned by the database.
create or replace function baseline_version() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform 1 from jrfs where id = new.jrf_id for update;
  select coalesce(max(version), 0) + 1 into new.version from project_baselines where jrf_id = new.jrf_id;
  return new;
end $$;
create trigger project_baselines_version before insert on project_baselines for each row execute function baseline_version();

create or replace function approve_baseline(p_baseline uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b project_baselines;
begin
  perform assert_can_act();
  if not has_role(auth.uid(), 'emo') then raise exception 'Only EMO can approve a baseline'; end if;
  select * into b from project_baselines where id = p_baseline for update;
  if not found then raise exception 'Baseline not found'; end if;
  if b.approved_at is not null then raise exception 'Baseline version % is already approved', b.version; end if;
  if b.entered_by = auth.uid() then raise exception 'The person who entered a baseline cannot approve it'; end if;
  perform set_config('app.approving', 'on', true);
  update project_baselines set approved_by = auth.uid(), approved_at = now() where id = p_baseline;
  perform set_config('app.approving', 'off', true);
  insert into jrf_events (jrf_id, actor_id, action, from_status, to_status, comment, snapshot)
  select b.jrf_id, auth.uid(), 'baseline_approved', j.status, j.status,
         format('Baseline version %s approved: BAC QAR %s, finish %s', b.version, to_char(b.bac, 'FM999,999,999,990.00'), to_char(b.baseline_finish, 'DD Mon YYYY')),
         to_jsonb(b)
    from jrfs j where j.id = b.jrf_id;
end $$;
revoke execute on function approve_baseline(uuid) from public, anon;
grant execute on function approve_baseline(uuid) to authenticated;

-- Metrics for the header. Runs with the caller's rights, so cost rows stay hidden from others.
create or replace function project_metrics(p_jrf uuid)
returns table (
  can_see boolean, requested numeric,
  baseline_version int, bac numeric, baseline_start date, baseline_finish date, pending_version int,
  status_date date, pv numeric, ev numeric, ac numeric,
  spi numeric, cpi numeric, sv numeric, cv numeric,
  eac numeric, eac_method text, etc numeric, vac numeric,
  forecast_finish date, finish_delta_days int, stale boolean
) language sql stable security invoker set search_path = public as $$
  with j as (select * from jrfs where id = p_jrf),
  b as (select * from project_baselines where jrf_id = p_jrf and approved_at is not null order by version desc limit 1),
  pend as (select max(version) v from project_baselines where jrf_id = p_jrf and approved_at is null
             and version > coalesce((select version from b), 0)),
  r as (select * from progress_reports where jrf_id = p_jrf order by status_date desc, entered_at desc limit 1),
  m as (
    select b.version, b.bac, b.baseline_start, b.baseline_finish, r.status_date, r.pv, r.ev, r.ac, r.etc_bottom_up, r.forecast_finish,
           case when r.pv > 0 then r.ev / r.pv end spi,
           case when r.ac > 0 then r.ev / r.ac end cpi
      from (select 1) one left join b on true left join r on true
  ),
  e as (
    select m.*,
      case when m.bac is null or m.status_date is null then null
           when m.etc_bottom_up is not null then m.ac + m.etc_bottom_up
           when m.cpi > 0 then m.bac / m.cpi end eac,
      case when m.bac is null or m.status_date is null then null
           when m.etc_bottom_up is not null then 'Bottom-up: AC + approved ETC'
           when m.cpi > 0 then 'Performance: BAC / CPI' end method
      from m
  )
  select can_see_costs(auth.uid(), p_jrf),
         (select case when budget_mode = 'budgeted' then budget_amount else estimated_cost end from j),
         e.version, e.bac, e.baseline_start, e.baseline_finish, (select v from pend),
         e.status_date, e.pv, e.ev, e.ac,
         e.spi, e.cpi,
         case when e.status_date is not null then e.ev - e.pv end,
         case when e.status_date is not null then e.ev - e.ac end,
         e.eac, e.method,
         case when e.eac is not null then e.eac - e.ac end,
         case when e.eac is not null then e.bac - e.eac end,
         e.forecast_finish,
         case when e.forecast_finish is not null and e.baseline_finish is not null then e.forecast_finish - e.baseline_finish end,
         e.status_date is not null and e.status_date < (now() at time zone 'Asia/Qatar')::date - 35
    from e;
$$;
revoke execute on function project_metrics(uuid) from public, anon;
grant execute on function project_metrics(uuid) to authenticated;
