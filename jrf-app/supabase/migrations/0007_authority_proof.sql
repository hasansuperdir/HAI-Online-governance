create function authority_proof_check() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.priority = 'authority' and new.status = 'head_review'
     and old.status in ('draft', 'returned_to_originator')
     and not exists (select 1 from jrf_attachments where jrf_id = new.id) then
    raise exception 'Authority obligation: attach the proof (regulation, memorandum, letter or email) before submitting';
  end if;
  return new;
end $$;
revoke execute on function authority_proof_check() from public, anon, authenticated;
create trigger jrfs_authority_proof before update on jrfs for each row execute function authority_proof_check();
