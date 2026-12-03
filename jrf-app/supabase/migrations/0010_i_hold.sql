-- Does the signed-in user hold this request right now? Used by the request page to
-- show the action buttons. (A draft has no task row yet, so the task list is not enough.)
create function i_hold(p_jrf uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_holder(auth.uid(), j) from jrfs j where j.id = p_jrf and can_see_jrf(auth.uid(), j)), false);
$$;
revoke execute on function i_hold(uuid) from public, anon;
grant execute on function i_hold(uuid) to authenticated;
