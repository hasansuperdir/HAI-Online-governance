-- HAI Job Request / Project backbone
-- Process agreed with Hasan on 2026-12-03 (flowchart board + written rules).
-- Everything that changes a request's status goes through jrf_transition(); the
-- event log is append-only; nothing is ever auto-approved.

-- ---------------------------------------------------------------- types
create type app_role as enum ('admin', 'emo', 'finance', 'hai', 'procurement', 'legal');
create type jrf_priority as enum ('normal', 'urgent', 'legal');
create type jrf_status as enum (
  'draft',                  -- originator writing
  'head_review',            -- department / BU head evaluating
  'returned_to_originator', -- head sent it back
  'head_preparing',         -- head filling scope, budget, justification
  'emo_review',
  'finance_review',         -- only for unbudgeted work, after EMO
  'returned_to_head',       -- EMO or Finance sent it back
  'hai_review',             -- feasibility / existing LPO check
  'active',                 -- now a project, RIBA stages running
  'emo_decision',           -- HAI asked EMO (stage gate, over-budget estimate)
  'handover_review',        -- head checks scope of work compliance
  'completed',
  'rejected',               -- closed by head after EMO rejection
  'withdrawn',              -- closed by originator
  'not_feasible',           -- closed by HAI, returned to head
  'closed_covered',         -- closed by HAI: covered by existing LPO / contract
  'suspended',              -- EMO, any stage
  'cancelled'               -- EMO, any stage
);
create type budget_mode as enum ('budgeted', 'unbudgeted');
create type expense_type as enum ('capex', 'opex');
create type funding_source as enum ('supplementary_budget', 'reallocation');
create type authority_status as enum ('not_started', 'submitted', 'under_review', 'approved', 'rejected');
create type co_status as enum ('claimed', 'under_review', 'agreed', 'determined', 'emo_approved', 'emo_rejected', 'withdrawn');

-- ---------------------------------------------------------------- people
create table departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z]{3}$'),
  name text not null,
  head_id uuid,
  created_at timestamptz not null default now()
);

create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  designation text not null default '',
  phone text not null default '',
  department_id uuid references departments (id),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table departments add constraint departments_head_fk foreign key (head_id) references profiles (id);

create table user_roles (
  user_id uuid not null references profiles (id) on delete cascade,
  role app_role not null,
  primary key (user_id, role)
);

-- A user hands their authority to someone else for a set period.
-- scope: a role name ('emo', 'hai', ...) or 'head' (department head duties).
create table delegations (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references profiles (id),
  to_user uuid not null references profiles (id),
  scope text not null check (scope in ('head', 'admin', 'emo', 'finance', 'hai', 'procurement', 'legal')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (from_user <> to_user)
);

-- ---------------------------------------------------------------- budget
-- Code format: <DEPT>-FY<yy>-<C|O>-<nnn>, e.g. FAC-FY26-C-014
create table budget_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z]{3}-FY[0-9]{2}-[CO]-[0-9]{3}$'),
  department_id uuid not null references departments (id),
  fiscal_year int not null,
  expense expense_type not null,
  description text not null default '',
  gl_account text not null default '',
  approved_amount numeric(14, 2) not null check (approved_amount >= 0),
  committed_amount numeric(14, 2) not null default 0,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- requests
create table jrfs (
  id uuid primary key default gen_random_uuid(),
  jrf_no text unique,
  title text not null,
  priority jrf_priority not null default 'normal',
  priority_reason text not null default '',
  status jrf_status not null default 'draft',
  status_before_suspend jrf_status,
  originator_id uuid not null references profiles (id),
  department_id uuid not null references departments (id),
  -- originator
  description text not null default '',
  -- department / BU head (the Job Request Form proper)
  scope_of_work text not null default '',
  requirements text not null default '',
  schedule_notes text not null default '',
  target_completion date,
  target_fixed boolean not null default false,
  benefit_justification text not null default '',
  budget_mode budget_mode,
  budget_code_id uuid references budget_codes (id),
  budget_amount numeric(14, 2),
  expense expense_type,
  non_revenue boolean not null default false,
  compliance_justification text not null default '',
  life_cycle_cost numeric(14, 2),
  estimated_cost numeric(14, 2),
  discount_rate numeric(5, 2) check (discount_rate is null or discount_rate >= 8),
  npv numeric(14, 2),
  irr_pct numeric(6, 2),
  payback_years numeric(6, 2),
  roi_pct numeric(8, 2),
  funding funding_source,
  head_signed_by uuid references profiles (id),
  head_signed_at timestamptz,
  -- HAI, once feasible
  project_code text unique,
  project_name text,
  current_riba_stage int check (current_riba_stage between 0 and 7),
  eta_manual date,
  eta_manual_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table jrf_year_counter (year int primary key, last int not null);

create function jrf_assign_number() returns trigger language plpgsql security definer set search_path = public as $$
declare y int := extract(year from now())::int; n int;
begin
  insert into jrf_year_counter (year, last) values (y, 1)
  on conflict (year) do update set last = jrf_year_counter.last + 1
  returning last into n;
  new.jrf_no := format('JRF-%s-%s', y, lpad(n::text, 3, '0'));
  return new;
end $$;
create trigger jrfs_number before insert on jrfs for each row execute function jrf_assign_number();

-- Status may only change inside jrf_transition().
create function jrf_guard() returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status
     and coalesce(current_setting('app.in_transition', true), '') <> 'on' then
    raise exception 'Status changes only through jrf_transition()';
  end if;
  if new.jrf_no is distinct from old.jrf_no or new.originator_id is distinct from old.originator_id then
    raise exception 'JRF number and originator cannot change';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger jrfs_guard before update on jrfs for each row execute function jrf_guard();

-- Append-only audit trail.
create table jrf_events (
  id bigint generated always as identity primary key,
  jrf_id uuid not null references jrfs (id),
  actor_id uuid references profiles (id),
  on_behalf_of uuid references profiles (id),
  action text not null,
  from_status jrf_status,
  to_status jrf_status,
  comment text not null default '',
  created_at timestamptz not null default now()
);
create function no_change() returns trigger language plpgsql as $$
begin raise exception 'The event log cannot be changed or deleted'; end $$;
create trigger jrf_events_append_only before update or delete on jrf_events
  for each row execute function no_change();

-- Who must act now, and by when. Never closes by itself.
create table tasks (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references jrfs (id),
  status jrf_status not null,
  assignee_user uuid references profiles (id),
  assignee_role text,            -- 'head', 'emo', 'finance', 'hai' when held by a group
  title text not null,
  due_at timestamptz not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by uuid references profiles (id)
);
create index tasks_open on tasks (jrf_id) where completed_at is null;

-- Response time per status, in days. Urgent and legal use urgent_days.
create table sla_rules (
  status jrf_status primary key,
  normal_days int not null,
  urgent_days int not null
);
insert into sla_rules values
  ('draft', 14, 7), ('head_review', 5, 2), ('returned_to_originator', 10, 3),
  ('head_preparing', 10, 3), ('emo_review', 5, 2), ('finance_review', 5, 2),
  ('returned_to_head', 10, 3), ('hai_review', 7, 3), ('emo_decision', 5, 2),
  ('handover_review', 10, 5), ('active', 365, 365), ('suspended', 30, 30);

-- Email outbox. A sender job delivers and stamps sent_at.
create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id),
  email text not null,
  jrf_id uuid references jrfs (id),
  priority jrf_priority not null default 'normal',
  subject text not null,
  body text not null,
  link_path text not null,
  due_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  error text
);

-- ---------------------------------------------------------------- project
create table riba_stages (
  jrf_id uuid not null references jrfs (id),
  stage int not null check (stage between 0 and 7),
  planned_start date,
  planned_end date,
  actual_end date,
  gate_approved_at timestamptz,
  gate_approved_by text not null default '',   -- 'EMO' or an authority name
  notes text not null default '',
  primary key (jrf_id, stage)
);

create table authority_items (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references jrfs (id),
  authority text not null,          -- Ashghal, Kahramaa, Municipality, Urban Planning, ...
  subject text not null default '',
  reference text not null default '',
  status authority_status not null default 'not_started',
  submitted_on date,
  notes text not null default '',
  updated_by uuid references profiles (id),
  updated_at timestamptz not null default now()
);

create table change_orders (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references jrfs (id),
  co_no text not null unique,
  claimant text not null,                 -- anyone may claim, inside or outside the system
  description text not null,
  claimed_amount numeric(14, 2),
  claimed_days int,
  status co_status not null default 'claimed',
  engineer_assessment text not null default '',
  determined_amount numeric(14, 2),
  determined_days int,
  emo_comment text not null default '',
  created_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  decided_by uuid references profiles (id),
  decided_at timestamptz
);

-- ---------------------------------------------------------------- helpers
create function has_role(uid uuid, r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles where user_id = uid and role = r)
      or exists (select 1 from delegations d join user_roles ur on ur.user_id = d.from_user and ur.role = r
                 where d.to_user = uid and d.scope = r::text and d.revoked_at is null
                   and now() between d.starts_at and d.ends_at);
$$;

create function is_head_of(uid uuid, dept uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from departments where id = dept and head_id = uid)
      or exists (select 1 from delegations d join departments dp on dp.head_id = d.from_user and dp.id = dept
                 where d.to_user = uid and d.scope = 'head' and d.revoked_at is null
                   and now() between d.starts_at and d.ends_at);
$$;

-- Who holds a request in a given status.
create function holder_kind(s jrf_status) returns text language sql immutable as $$
  select case s
    when 'draft' then 'originator' when 'returned_to_originator' then 'originator'
    when 'head_review' then 'head' when 'head_preparing' then 'head'
    when 'returned_to_head' then 'head' when 'handover_review' then 'head'
    when 'emo_review' then 'emo' when 'emo_decision' then 'emo' when 'suspended' then 'emo'
    when 'finance_review' then 'finance'
    when 'hai_review' then 'hai' when 'active' then 'hai'
    else null end;
$$;

create function can_see_jrf(uid uuid, j jrfs) returns boolean
language sql stable security definer set search_path = public as $$
  select j.originator_id = uid
      or is_head_of(uid, j.department_id)
      or has_role(uid, 'admin') or has_role(uid, 'emo') or has_role(uid, 'hai')
      or has_role(uid, 'finance') or has_role(uid, 'procurement') or has_role(uid, 'legal');
$$;

create function is_holder(uid uuid, j jrfs) returns boolean
language sql stable security definer set search_path = public as $$
  select case holder_kind(j.status)
    when 'originator' then j.originator_id = uid
    when 'head' then is_head_of(uid, j.department_id)
    when 'emo' then has_role(uid, 'emo')
    when 'finance' then has_role(uid, 'finance')
    when 'hai' then has_role(uid, 'hai')
    else false end;
$$;

-- People to notify for a holder: the holders themselves plus their active delegates.
create function holder_users(j jrfs) returns setof uuid
language sql stable security definer set search_path = public as $$
  with base as (
    select j.originator_id as uid where holder_kind(j.status) = 'originator'
    union select head_id from departments where id = j.department_id and holder_kind(j.status) = 'head'
    union select user_id from user_roles where holder_kind(j.status) in ('emo', 'finance', 'hai')
                                         and role::text = holder_kind(j.status)
  )
  select uid from base where uid is not null
  union
  select d.to_user from delegations d join base b on b.uid = d.from_user
   where d.revoked_at is null and now() between d.starts_at and d.ends_at
     and d.scope = case holder_kind(j.status) when 'originator' then 'none' else holder_kind(j.status) end;
$$;

-- ---------------------------------------------------------------- the workflow
-- One place that knows every allowed move. Returns the new status.
create function jrf_transition(p_jrf uuid, p_action text, p_comment text default '')
returns jrf_status language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  j jrfs;
  nxt jrf_status;
  prev jrf_status;
  closing constant jrf_status[] := array['completed', 'rejected', 'withdrawn', 'not_feasible',
                                         'closed_covered', 'cancelled']::jrf_status[];
  due timestamptz;
  u uuid;
  pr profiles;
  ask text;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select * into j from jrfs where id = p_jrf for update;
  if not found then raise exception 'Request not found'; end if;
  if j.status = any (closing) then raise exception '% is closed', j.jrf_no; end if;

  -- EMO powers at any open stage
  if p_action in ('suspend', 'cancel', 'resume') then
    if not has_role(uid, 'emo') then raise exception 'Only EMO can % a request', p_action; end if;
    if coalesce(trim(p_comment), '') = '' then raise exception 'A reason is required'; end if;
    if p_action = 'suspend' and j.status <> 'suspended' then nxt := 'suspended';
    elsif p_action = 'resume' and j.status = 'suspended' then nxt := j.status_before_suspend;
    elsif p_action = 'cancel' then nxt := 'cancelled';
    else raise exception 'Cannot % from %', p_action, j.status; end if;
  else
    if not is_holder(uid, j) then raise exception 'You do not hold % at this step', j.jrf_no; end if;
    nxt := case
      when j.status in ('draft', 'returned_to_originator') and p_action = 'submit' then 'head_review'
      when j.status in ('draft', 'returned_to_originator') and p_action = 'withdraw' then 'withdrawn'
      when j.status = 'head_review' and p_action = 'accept' then 'head_preparing'
      when j.status = 'head_review' and p_action = 'return' then 'returned_to_originator'
      when j.status = 'head_preparing' and p_action = 'submit' then 'emo_review'
      when j.status = 'head_preparing' and p_action = 'return' then 'returned_to_originator'
      when j.status = 'returned_to_head' and p_action = 'resubmit' then 'emo_review'
      when j.status = 'returned_to_head' and p_action = 'reject' then 'rejected'
      when j.status = 'emo_review' and p_action = 'approve' then
        case when j.budget_mode = 'unbudgeted' then 'finance_review'::jrf_status else 'hai_review'::jrf_status end
      when j.status = 'emo_review' and p_action = 'return' then 'returned_to_head'
      when j.status = 'finance_review' and p_action = 'approve' then 'hai_review'
      when j.status = 'finance_review' and p_action = 'return' then 'returned_to_head'
      when j.status = 'hai_review' and p_action = 'not_feasible' then 'not_feasible'
      when j.status = 'hai_review' and p_action = 'covered' then 'closed_covered'
      when j.status = 'hai_review' and p_action = 'accept' then 'active'
      when j.status = 'active' and p_action = 'ask_emo' then 'emo_decision'
      when j.status = 'active' and p_action = 'handover' then 'handover_review'
      when j.status = 'emo_decision' and p_action = 'decide' then 'active'
      when j.status = 'handover_review' and p_action = 'accept' then 'completed'
      when j.status = 'handover_review' and p_action = 'return' then 'active'
      else null end;
    if nxt is null then raise exception 'Action "%" is not allowed at %', p_action, j.status; end if;
  end if;

  -- what each move needs before it can happen
  if p_action in ('return', 'reject', 'not_feasible', 'covered', 'ask_emo', 'decide')
     and coalesce(trim(p_comment), '') = '' then
    raise exception 'Please write the reason';
  end if;
  if j.status = 'head_preparing' and p_action = 'submit' or j.status = 'returned_to_head' and p_action = 'resubmit' then
    if coalesce(j.scope_of_work, '') = '' or coalesce(j.benefit_justification, '') = '' or j.budget_mode is null
       or j.target_completion is null then
      raise exception 'Scope of work, target date, budget and justification are required';
    end if;
    if j.budget_mode = 'budgeted' and (j.budget_code_id is null or j.budget_amount is null) then
      raise exception 'Budget code and amount are required for budgeted work';
    end if;
    if j.budget_mode = 'unbudgeted' then
      if j.estimated_cost is null or j.funding is null then
        raise exception 'Estimated cost and funding source are required for unbudgeted work';
      end if;
      if j.non_revenue and coalesce(j.compliance_justification, '') = '' then
        raise exception 'Compliance / risk justification is required for non-revenue work';
      end if;
      if not j.non_revenue and (j.discount_rate is null or j.npv is null or j.irr_pct is null
                                or j.payback_years is null or j.roi_pct is null) then
        raise exception 'Discount rate (8%% minimum), NPV, IRR, payback and ROI are required';
      end if;
    end if;
  end if;
  if p_action = 'accept' and j.status = 'hai_review'
     and (coalesce(j.project_code, '') = '' or coalesce(j.project_name, '') = '') then
    raise exception 'Give the project a code and name before accepting it';
  end if;

  prev := j.status;
  perform set_config('app.in_transition', 'on', true);
  update jrfs set
    status = nxt,
    status_before_suspend = case when nxt = 'suspended' then j.status else status_before_suspend end,
    head_signed_by = case when nxt = 'emo_review' and j.status in ('head_preparing', 'returned_to_head') then uid else head_signed_by end,
    head_signed_at = case when nxt = 'emo_review' and j.status in ('head_preparing', 'returned_to_head') then now() else head_signed_at end
  where id = p_jrf returning * into j;
  perform set_config('app.in_transition', 'off', true);

  insert into jrf_events (jrf_id, actor_id, action, from_status, to_status, comment)
  values (p_jrf, uid, p_action, prev, nxt, coalesce(p_comment, ''));

  update tasks set completed_at = now(), completed_by = uid where jrf_id = p_jrf and completed_at is null;

  if holder_kind(nxt) is not null then
    select now() + make_interval(days => case when j.priority = 'normal' then s.normal_days else s.urgent_days end)
      into due from sla_rules s where s.status = nxt;
    due := coalesce(due, now() + interval '5 days');
    ask := case nxt
      when 'head_review' then 'Evaluate the request and accept or return it'
      when 'returned_to_originator' then 'Revise and resubmit, or withdraw'
      when 'head_preparing' then 'Complete and sign the Job Request Form'
      when 'emo_review' then 'Approve or return the Job Request Form'
      when 'finance_review' then 'Approve or return the unbudgeted request'
      when 'returned_to_head' then 'Revise and resubmit to EMO, or reject to the originator'
      when 'hai_review' then 'Review feasibility and existing LPO / contract cover'
      when 'active' then 'Run the project stages'
      when 'emo_decision' then 'Decide on HAI''s request'
      when 'handover_review' then 'Check the scope of work is complied and accept or return'
      when 'suspended' then 'Resume or cancel the suspended request'
      else 'Action required' end;
    insert into tasks (jrf_id, status, assignee_user, assignee_role, title, due_at)
    values (p_jrf, nxt,
            case when holder_kind(nxt) = 'originator' then j.originator_id end,
            case when holder_kind(nxt) <> 'originator' then holder_kind(nxt) end,
            ask, due);
    for u in select * from holder_users(j) loop
      select * into pr from profiles where id = u and is_active;
      if found then
        insert into notifications (user_id, email, jrf_id, priority, subject, body, link_path, due_at)
        values (u, pr.email, p_jrf, j.priority,
                case when j.priority <> 'normal' then upper(j.priority::text) || ': ' else '' end
                  || coalesce(j.project_code || ' ', '') || j.jrf_no || ' ' || j.title || ': ' || ask,
                ask || '.' || E'\n' || 'Requested by the previous step: ' || coalesce(nullif(p_comment, ''), 'no comment') || E'\n'
                  || case when j.priority <> 'normal' then 'Priority: ' || upper(j.priority::text) || '. Reason: ' || j.priority_reason || E'\n' else '' end
                  || 'Please respond by ' || to_char(due at time zone 'Asia/Qatar', 'DD Mon YYYY') || '. '
                  || 'You are accountable for any delay caused after this date. There is no automatic approval.',
                '/jrf/' || p_jrf, due);
      end if;
    end loop;
  end if;
  return nxt;
end $$;
