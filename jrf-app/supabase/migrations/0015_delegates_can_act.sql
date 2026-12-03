-- Delegates can act on a step while the delegation is active and not revoked.
-- The delegator must themselves hold that step (head of the department, or the role).
create or replace function is_holder(uid uuid, j jrfs) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = uid and is_active) and (
    case holder_kind(j.status)
      when 'originator' then j.originator_id = uid
      when 'head' then is_head_of(uid, j.department_id)
      when 'emo' then has_role(uid, 'emo')
      when 'finance' then has_role(uid, 'finance')
      when 'legal' then has_role(uid, 'legal')
      when 'hai' then has_role(uid, 'hai')
      else false end
    or (holder_kind(j.status) in ('head','emo','finance','legal','hai') and exists (
      select 1 from delegations d
      where d.to_user = uid and d.revoked_at is null and now() between d.starts_at and d.ends_at
        and d.scope::text = holder_kind(j.status)::text
        and case holder_kind(j.status)
              when 'head' then is_head_of(d.from_user, j.department_id)
              else has_role(d.from_user, holder_kind(j.status)::text::app_role) end))
  );
$$;
