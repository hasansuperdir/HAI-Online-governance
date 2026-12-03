-- Security review (2026-12-03), closing gaps found against the A3 report's rules.
-- 1. Each holder may change only the fields of their own step. Before this, a holder
--    could change any column the row-level policy let them reach (for example HAI could
--    have edited the approved budget after EMO approval).
create or replace function jrf_field_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  allowed text[];
begin
  if coalesce(current_setting('app.in_transition', true), '') = 'on' or auth.uid() is null then
    return new;  -- status moves go through jrf_transition; null uid = administrator SQL
  end if;
  allowed := case
    when old.status in ('draft', 'returned_to_originator') then
      array['title', 'description', 'priority', 'priority_reason']
    when old.status in ('head_preparing', 'returned_to_head') then
      array['scope_of_work', 'requirements', 'schedule_notes', 'target_completion', 'target_fixed',
            'benefit_justification', 'budget_mode', 'expense', 'budget_code_id', 'budget_amount',
            'estimated_cost', 'funding', 'non_revenue', 'compliance_justification', 'life_cycle_cost',
            'discount_rate', 'npv', 'irr_pct', 'payback_years', 'roi_pct']
    when old.status in ('hai_review', 'active') then
      array['project_code', 'project_name', 'current_riba_stage', 'eta_manual', 'eta_manual_by']
    else array[]::text[] end;
  if (to_jsonb(new) - allowed - 'updated_at') is distinct from (to_jsonb(old) - allowed - 'updated_at') then
    raise exception 'At this step you can only change: %',
      coalesce(nullif(array_to_string(allowed, ', '), ''), 'nothing');
  end if;
  return new;
end $$;
revoke execute on function jrf_field_guard() from public, anon, authenticated;
create trigger jrfs_field_guard before update on jrfs for each row execute function jrf_field_guard();

-- 2. Documents: users may add and read, never change or remove.
revoke update, delete, truncate on jrf_attachments from authenticated, anon;

-- 3. The audit trail cannot be emptied in one statement either (TRUNCATE skips row triggers).
create or replace function no_truncate() returns trigger language plpgsql set search_path = public as $$
begin raise exception 'The audit trail cannot be emptied'; end $$;
revoke execute on function no_truncate() from public, anon, authenticated;
create trigger jrf_events_no_truncate before truncate on jrf_events for each statement execute function no_truncate();
create trigger jrf_attachments_no_truncate before truncate on jrf_attachments for each statement execute function no_truncate();
