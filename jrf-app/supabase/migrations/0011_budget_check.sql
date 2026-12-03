-- Budget check on a request (Hasan, 2026-12-03): show the code's approved amount, what other
-- open requests already claim against it, what is left, and whether this request fits.
create function budget_check(p_jrf uuid)
returns table (approved numeric, committed numeric, claimed_by_others numeric, remaining numeric, requested numeric, within boolean)
language sql stable security definer set search_path = public as $$
  select b.approved_amount, b.committed_amount, coalesce(o.claimed, 0),
         b.approved_amount - b.committed_amount - coalesce(o.claimed, 0),
         j.budget_amount,
         coalesce(j.budget_amount, 0) <= b.approved_amount - b.committed_amount - coalesce(o.claimed, 0)
  from jrfs j
  join budget_codes b on b.id = j.budget_code_id
  left join lateral (
    select sum(x.budget_amount) claimed from jrfs x
    where x.budget_code_id = j.budget_code_id and x.id <> j.id and x.budget_mode = 'budgeted'
      and x.status not in ('draft', 'withdrawn', 'rejected', 'not_feasible', 'closed_covered', 'cancelled')
  ) o on true
  where j.id = p_jrf and can_see_jrf(auth.uid(), j);
$$;
revoke execute on function budget_check(uuid) from public, anon;
grant execute on function budget_check(uuid) to authenticated;
