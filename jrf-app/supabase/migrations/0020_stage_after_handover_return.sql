-- A request returned from handover stays at Stage 6 while HAI closes out the owner's comments.
create or replace function lifecycle_stage(j jrfs) returns int
language sql stable security definer set search_path = public as $$
  with s as (select case when j.status = 'suspended' then j.status_before_suspend else j.status end st),
  rec as (select max(stage) filter (where stage between 3 and 5) d, max(stage) filter (where stage in (7, 8)) o
            from lifecycle_events where jrf_id = j.id),
  ho as (select exists (select 1 from jrf_events where jrf_id = j.id and to_status = 'handover_review') h)
  select case
    when s.st in ('draft', 'head_review', 'returned_to_originator', 'head_preparing', 'returned_to_head', 'legal_review', 'withdrawn', 'rejected') then 0
    when s.st = 'emo_review' then 1
    when s.st in ('finance_review', 'hai_review', 'closed_covered', 'not_feasible') then 2
    when s.st in ('active', 'emo_decision') and ho.h then 6
    when s.st in ('active', 'emo_decision') then greatest(2, coalesce(rec.d, 2))
    when s.st = 'handover_review' then 6
    when s.st = 'completed' then coalesce(rec.o, 6)
    when s.st = 'cancelled' then greatest(coalesce(rec.d, 0), 0)
    else null end
  from s, rec, ho;
$$;
