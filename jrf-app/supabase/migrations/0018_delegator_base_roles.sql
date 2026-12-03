-- Fix found in testing: has_role() and is_head_of() already count delegations, so delegator_for()
-- treated a delegate as a direct holder and never recorded who they acted for.
create or replace function delegator_for(uid uuid, j jrfs) returns uuid
language sql stable security definer set search_path = public as $$
  select case when (case holder_kind(j.status)
      when 'originator' then j.originator_id = uid
      when 'head' then exists (select 1 from departments where id = j.department_id and head_id = uid)
      when 'emo' then exists (select 1 from user_roles where user_id = uid and role = 'emo')
      when 'finance' then exists (select 1 from user_roles where user_id = uid and role = 'finance')
      when 'legal' then exists (select 1 from user_roles where user_id = uid and role = 'legal')
      when 'hai' then exists (select 1 from user_roles where user_id = uid and role = 'hai')
      else false end)
    then null
    else (select d.from_user from delegations d
           where d.to_user = uid and d.revoked_at is null and now() between d.starts_at and d.ends_at
             and d.scope = holder_kind(j.status)
           order by d.created_at limit 1) end;
$$;
