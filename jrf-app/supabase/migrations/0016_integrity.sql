-- Codex QA handoff, P0 integrity fixes.

-- DB-01: JRF numbers keep at least three digits and never truncate above 999.
create or replace function jrf_assign_number() returns trigger
language plpgsql security definer set search_path = public as $$
declare y int := extract(year from now())::int; n int;
begin
  insert into jrf_year_counter (year, last) values (y, 1)
  on conflict (year) do update set last = jrf_year_counter.last + 1
  returning last into n;
  new.jrf_no := format('JRF-%s-%s', y, case when n < 1000 then lpad(n::text, 3, '0') else n::text end);
  return new;
end $$;

-- AUTH-06: active account and two-step verification enforced in the database.
create or replace function can_act() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select auth.uid() is not null
     and exists (select 1 from public.profiles where id = auth.uid() and is_active)
     and (not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
          or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2');
$$;
create or replace function assert_can_act() returns void
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and is_active) then
    raise exception 'Your account is not active. Ask the HAI admin.';
  end if;
  if exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
     and coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'Complete two-step verification first';
  end if;
end $$;
revoke execute on function can_act() from public, anon;
revoke execute on function assert_can_act() from public, anon;
grant execute on function can_act() to authenticated;

drop policy if exists originate on jrfs;
create policy originate on jrfs for insert to authenticated
  with check (originator_id = auth.uid() and status = 'draft' and can_act());

-- REQ-01, JRF-02, JRF-04, ACT-07: field rules checked by the database.
create or replace function jrf_validate() returns trigger
language plpgsql set search_path = public as $$
declare bc budget_codes;
  bad constant numeric[] := array['NaN', 'Infinity', '-Infinity']::numeric[];
begin
  new.title := btrim(coalesce(new.title, ''));
  new.description := btrim(coalesce(new.description, ''));
  if new.title = '' then raise exception 'Title is required'; end if;
  if length(new.title) > 120 then raise exception 'Title is limited to 120 characters'; end if;
  if new.description = '' then raise exception 'Describe what is needed'; end if;
  if length(new.description) > 500 then raise exception 'The request text is limited to 500 characters'; end if;
  if new.budget_amount = any (bad) or new.estimated_cost = any (bad) or new.life_cycle_cost = any (bad)
     or new.npv = any (bad) or new.irr_pct = any (bad) or new.roi_pct = any (bad)
     or new.payback_years = any (bad) or new.discount_rate = any (bad) then
    raise exception 'Amounts must be ordinary numbers';
  end if;
  if new.budget_amount is not null and new.budget_amount <= 0 then raise exception 'Amount needed must be more than zero'; end if;
  if new.estimated_cost is not null and new.estimated_cost <= 0 then raise exception 'Estimated cost must be more than zero'; end if;
  if new.life_cycle_cost is not null and new.life_cycle_cost < 0 then raise exception 'Life-cycle cost cannot be negative'; end if;
  if new.payback_years is not null and new.payback_years < 0 then raise exception 'Payback cannot be negative'; end if;
  if new.discount_rate is not null and new.discount_rate < 8 then raise exception 'Discount rate must be at least 8%%'; end if;
  if new.budget_code_id is not null then
    select * into bc from budget_codes where id = new.budget_code_id;
    if bc.department_id is distinct from new.department_id then
      raise exception 'Budget code % belongs to another department', bc.code;
    end if;
    if new.expense is not null and bc.expense is distinct from new.expense then
      raise exception 'Budget code % is %, but the form says %', bc.code, upper(bc.expense::text), upper(new.expense::text);
    end if;
  end if;
  if new.project_code is not null then
    new.project_code := upper(btrim(new.project_code));
    if new.project_code !~ '^[A-Z0-9][A-Z0-9-]{1,19}$' then
      raise exception 'Project code: 2 to 20 letters, digits or hyphens, e.g. A200';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists jrfs_validate on jrfs;
create trigger jrfs_validate before insert or update on jrfs for each row execute function jrf_validate();

alter table budget_codes drop constraint if exists budget_codes_amount_positive;
alter table budget_codes add constraint budget_codes_amount_positive
  check (approved_amount > 0 and approved_amount <> 'NaN'::numeric and committed_amount >= 0);

-- Field guard also requires an active, verified account.
create or replace function jrf_field_guard() returns trigger language plpgsql set search_path = public as $$
declare allowed text[];
begin
  if coalesce(current_setting('app.in_transition', true), '') = 'on' or auth.uid() is null then return new; end if;
  perform assert_can_act();
  allowed := case
    when old.status in ('draft','returned_to_originator') then array['title','description','priority','priority_reason']
    when old.status in ('head_preparing','returned_to_head') then array['scope_of_work','requirements','schedule_notes','target_completion','target_fixed','benefit_justification','budget_mode','expense','budget_code_id','budget_amount','estimated_cost','funding','non_revenue','compliance_justification','life_cycle_cost','discount_rate','npv','irr_pct','payback_years','roi_pct']
    when old.status in ('hai_review','active') then array['project_code','project_name','current_riba_stage','eta_manual','eta_manual_by']
    else array[]::text[] end;
  if (to_jsonb(new) - allowed - 'updated_at') is distinct from (to_jsonb(old) - allowed - 'updated_at') then
    raise exception 'At this step you can only change: %', coalesce(nullif(array_to_string(allowed, ', '), ''), 'nothing');
  end if;
  return new;
end $$;

-- DTL-04, JRF-01/05: every field edit and every signature is written to the permanent history.
alter table jrf_events add column if not exists snapshot jsonb;

create or replace function jrf_log_edit() returns trigger
language plpgsql security definer set search_path = public as $$
declare diff jsonb := '{}'; k text; skip constant text[] := array['updated_at', 'status', 'status_before_suspend', 'head_signed_by', 'head_signed_at'];
begin
  if coalesce(current_setting('app.in_transition', true), '') = 'on' then return new; end if;
  for k in select jsonb_object_keys(to_jsonb(new)) loop
    if not k = any (skip) and (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k) then
      diff := diff || jsonb_build_object(k, jsonb_build_array(to_jsonb(old) -> k, to_jsonb(new) -> k));
    end if;
  end loop;
  if diff <> '{}' then
    insert into jrf_events (jrf_id, actor_id, action, from_status, to_status, comment, snapshot)
    values (new.id, auth.uid(), 'edit', old.status, new.status,
            'Changed: ' || (select string_agg(replace(x, '_', ' '), ', ') from jsonb_object_keys(diff) x), diff);
  end if;
  return new;
end $$;
drop trigger if exists jrfs_log_edit on jrfs;
create trigger jrfs_log_edit after update on jrfs for each row execute function jrf_log_edit();

-- ADM-04: person and roles saved in one transaction, checked before any change.
create or replace function admin_save_person(p_user uuid, p_full_name text, p_designation text,
  p_department uuid, p_active boolean, p_roles app_role[])
returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_guard();
  perform assert_can_act();
  if p_user = auth.uid() and not ('admin' = any (coalesce(p_roles, '{}'))) then
    raise exception 'You cannot remove your own admin role';
  end if;
  if p_user = auth.uid() and not p_active then raise exception 'You cannot deactivate your own account'; end if;
  if btrim(coalesce(p_full_name, '')) = '' then raise exception 'Full name is required'; end if;
  update profiles set full_name = btrim(p_full_name), designation = btrim(coalesce(p_designation, '')),
                      department_id = p_department, is_active = p_active
   where id = p_user;
  if not found then raise exception 'Person not found'; end if;
  delete from user_roles where user_id = p_user and not (role = any (coalesce(p_roles, '{}')));
  insert into user_roles (user_id, role) select p_user, r from unnest(coalesce(p_roles, '{}')) r on conflict do nothing;
end $$;
revoke execute on function admin_save_person(uuid, text, text, uuid, boolean, app_role[]) from public, anon;
grant execute on function admin_save_person(uuid, text, text, uuid, boolean, app_role[]) to authenticated;

-- Who a delegate is acting for, so the history names both people.
create or replace function delegator_for(uid uuid, j jrfs) returns uuid
language sql stable security definer set search_path = public as $$
  select case when (case holder_kind(j.status)
      when 'originator' then j.originator_id = uid
      when 'head' then is_head_of(uid, j.department_id)
      when 'emo' then has_role(uid, 'emo') when 'finance' then has_role(uid, 'finance')
      when 'legal' then has_role(uid, 'legal') when 'hai' then has_role(uid, 'hai') else false end)
    then null
    else (select d.from_user from delegations d
           where d.to_user = uid and d.revoked_at is null and now() between d.starts_at and d.ends_at
             and d.scope = holder_kind(j.status)
           order by d.created_at limit 1) end;
$$;
revoke execute on function delegator_for(uuid, jrfs) from public, anon;

-- ACT-10: EMO can suspend or cancel any submitted request. A draft was never submitted,
-- so only its originator can withdraw it. Signing stores a frozen copy of the signed form.
create or replace function jrf_transition(p_jrf uuid, p_action text, p_comment text default '')
returns jrf_status language plpgsql security definer set search_path = public as $function$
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
  behalf uuid;
  signing boolean := false;
begin
  perform assert_can_act();
  select * into j from jrfs where id = p_jrf for update;
  if not found then raise exception 'Request not found'; end if;
  if j.status = any (closing) then raise exception '% is closed', j.jrf_no; end if;

  if p_action in ('suspend', 'cancel', 'resume') then
    if not has_role(uid, 'emo') then raise exception 'Only EMO can % a request', p_action; end if;
    if j.status = 'draft' then raise exception '% is a draft that was never submitted: only its originator can withdraw it', j.jrf_no; end if;
    if coalesce(trim(p_comment), '') = '' then raise exception 'A reason is required'; end if;
    if p_action = 'suspend' and j.status <> 'suspended' then nxt := 'suspended';
    elsif p_action = 'resume' and j.status = 'suspended' then nxt := j.status_before_suspend;
    elsif p_action = 'cancel' then nxt := 'cancelled';
    else raise exception 'Cannot % from %', p_action, j.status; end if;
  else
    if not is_holder(uid, j) then raise exception 'You do not hold % at this step', j.jrf_no; end if;
    behalf := delegator_for(uid, j);
    nxt := case
      when j.status in ('draft', 'returned_to_originator') and p_action = 'submit' then 'head_review'
      when j.status in ('draft', 'returned_to_originator') and p_action = 'withdraw' then 'withdrawn'
      when j.status = 'head_review' and p_action = 'accept' then 'head_preparing'
      when j.status = 'head_review' and p_action = 'return' then 'returned_to_originator'
      when j.status = 'head_preparing' and p_action = 'submit' then
        case when j.priority = 'legal' then 'legal_review'::jrf_status else 'emo_review'::jrf_status end
      when j.status = 'head_preparing' and p_action = 'return' then 'returned_to_originator'
      when j.status = 'returned_to_head' and p_action = 'resubmit' then
        case when j.priority = 'legal' then 'legal_review'::jrf_status else 'emo_review'::jrf_status end
      when j.status = 'legal_review' and p_action = 'confirm' then 'emo_review'
      when j.status = 'legal_review' and p_action = 'return' then 'returned_to_head'
      when j.status = 'returned_to_head' and p_action = 'reject' then 'rejected'
      when j.status = 'emo_review' and p_action = 'approve' then
        case when j.budget_mode = 'unbudgeted' then 'finance_review'::jrf_status else 'hai_review'::jrf_status end
      when j.status = 'emo_review' and p_action = 'return' then 'returned_to_head'
      when j.status = 'finance_review' and p_action = 'approve' then 'hai_review'
      when j.status = 'finance_review' and p_action = 'return' then 'emo_review'
      when j.status = 'hai_review' and p_action = 'not_feasible' then 'returned_to_head'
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

  if p_action in ('return', 'reject', 'not_feasible', 'covered', 'ask_emo', 'decide', 'withdraw')
     and coalesce(trim(p_comment), '') = '' then
    raise exception 'Please write the reason';
  end if;
  signing := j.status = 'head_preparing' and p_action = 'submit' or j.status = 'returned_to_head' and p_action = 'resubmit';
  if signing then
    if coalesce(btrim(j.scope_of_work), '') = '' or coalesce(btrim(j.benefit_justification), '') = '' or j.budget_mode is null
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
      if j.non_revenue and coalesce(btrim(j.compliance_justification), '') = '' then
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
    head_signed_by = case when signing then uid else head_signed_by end,
    head_signed_at = case when signing then now() else head_signed_at end
  where id = p_jrf returning * into j;
  perform set_config('app.in_transition', 'off', true);

  insert into jrf_events (jrf_id, actor_id, on_behalf_of, action, from_status, to_status, comment, snapshot)
  values (p_jrf, uid, behalf, p_action, prev, nxt, coalesce(p_comment, ''),
          case when signing then to_jsonb(j) - 'updated_at' - 'status_before_suspend' end);

  update tasks set completed_at = now(), completed_by = uid where jrf_id = p_jrf and completed_at is null;

  if holder_kind(nxt) is not null then
    select now() + make_interval(days => case when j.priority = 'normal' then s.normal_days else s.urgent_days end)
      into due from sla_rules s where s.status = nxt;
    due := coalesce(due, now() + interval '5 days');
    ask := case nxt
      when 'head_review' then 'Evaluate the request and accept or return it'
      when 'returned_to_originator' then 'Revise and resubmit, or withdraw'
      when 'head_preparing' then 'Complete and sign the Job Request Form'
      when 'emo_review' then case when prev = 'finance_review' then 'Finance did not approve the funding: return to the department head, or cancel' else 'Approve or return the Job Request Form' end
      when 'finance_review' then 'Approve or return the unbudgeted request'
      when 'legal_review' then 'Verify the legal obligation, then confirm or return it to the department head'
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
end $function$;
