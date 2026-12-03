-- Legal verification step (Hasan, 2026-12-03): a request marked "Legal obligation"
-- goes from the department head to Legal, and only reaches EMO once Legal confirms it.
create or replace function holder_kind(s jrf_status) returns text language sql immutable set search_path = public as $$
  select case s
    when 'draft' then 'originator' when 'returned_to_originator' then 'originator'
    when 'head_review' then 'head' when 'head_preparing' then 'head'
    when 'returned_to_head' then 'head' when 'handover_review' then 'head'
    when 'emo_review' then 'emo' when 'emo_decision' then 'emo' when 'suspended' then 'emo'
    when 'finance_review' then 'finance'
    when 'legal_review' then 'legal'
    when 'hai_review' then 'hai' when 'active' then 'hai'
    else null end;
$$;

create or replace function is_holder(uid uuid, j jrfs) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = uid and is_active) and case holder_kind(j.status)
    when 'originator' then j.originator_id = uid
    when 'head' then is_head_of(uid, j.department_id)
    when 'emo' then has_role(uid, 'emo')
    when 'finance' then has_role(uid, 'finance')
    when 'legal' then has_role(uid, 'legal')
    when 'hai' then has_role(uid, 'hai')
    else false end;
$$;

create or replace function holder_users(j jrfs) returns setof uuid
language sql stable security definer set search_path = public as $$
  with base as (
    select j.originator_id as uid where holder_kind(j.status) = 'originator'
    union select head_id from departments where id = j.department_id and holder_kind(j.status) = 'head'
    union select user_id from user_roles where holder_kind(j.status) in ('emo', 'finance', 'legal', 'hai')
                                         and role::text = holder_kind(j.status)
  )
  select uid from base where uid is not null
  union
  select d.to_user from delegations d join base b on b.uid = d.from_user
   where d.revoked_at is null and now() between d.starts_at and d.ends_at
     and d.scope = case holder_kind(j.status) when 'originator' then 'none' else holder_kind(j.status) end;
$$;

create or replace function jrf_transition(p_jrf uuid, p_action text, p_comment text default '')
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
    head_signed_by = case when nxt in ('emo_review', 'legal_review') and j.status in ('head_preparing', 'returned_to_head') then uid else head_signed_by end,
    head_signed_at = case when nxt in ('emo_review', 'legal_review') and j.status in ('head_preparing', 'returned_to_head') then now() else head_signed_at end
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
end $$;

insert into sla_rules values ('legal_review', 5, 2) on conflict (status) do nothing;

-- Legal holds the request while verifying; the head cannot edit it meanwhile.
alter policy holder_edits on jrfs
  using (is_holder(auth.uid(), jrfs) and status not in ('suspended', 'emo_review', 'finance_review', 'emo_decision', 'legal_review'))
  with check (is_holder(auth.uid(), jrfs) or current_setting('app.in_transition', true) = 'on');
