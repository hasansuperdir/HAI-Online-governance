-- Handover needs stages 3 to 5 each completed, or skipped with a reason. Entered alone is not enough.
create or replace function handover_ready(p_jrf uuid) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(s::text, ', ' order by s)
    from generate_series(3, 5) s
   where not exists (select 1 from lifecycle_events e where e.jrf_id = p_jrf and e.stage = s and e.kind in ('completed', 'skipped'));
$$;

-- Stage 8 needs a Stage 7 record first (owner use, or a skip with a documented reason).
-- Stage 8 cannot be skipped; entered = disposal initiated, completed = disposal completed.
create or replace function lifecycle_order() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stage = 8 then
    if new.kind = 'skipped' then raise exception 'End of life cannot be skipped. Record disposal initiated or completed'; end if;
    if not exists (select 1 from lifecycle_events where jrf_id = new.jrf_id and stage = 7) then
      raise exception 'Record Stage 7 owner use first, or skip it with a documented reason';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists lifecycle_events_order on lifecycle_events;
create trigger lifecycle_events_order before insert on lifecycle_events for each row execute function lifecycle_order();

create or replace function handover_gate() returns trigger language plpgsql set search_path = public as $$
declare missing text;
begin
  if old.status = 'active' and new.status = 'handover_review' then
    missing := handover_ready(new.id);
    if missing is not null then
      raise exception 'Mark RIBA stage % as completed, or skipped with a reason, before handover', missing;
    end if;
  end if;
  return new;
end $$;
