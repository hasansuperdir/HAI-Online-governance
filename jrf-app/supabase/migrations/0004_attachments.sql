-- Documents attached to a request. Files live in the private storage bucket
-- "jrf-files" under <jrf id>/<random>/<file name>; this table is the register.
create table jrf_attachments (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references jrfs (id),
  path text not null unique,
  file_name text not null,
  size_bytes bigint not null default 0,
  status_at_upload jrf_status,
  uploaded_by uuid not null references profiles (id) default auth.uid(),
  uploaded_at timestamptz not null default now()
);
alter table jrf_attachments enable row level security;

-- Who may add a document: anyone who can see the request while it is open.
create function can_attach(uid uuid, p_jrf uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from jrfs j where j.id = p_jrf and can_see_jrf(uid, j)
                 and j.status not in ('completed', 'rejected', 'withdrawn', 'not_feasible', 'closed_covered', 'cancelled'));
$$;
revoke execute on function can_attach(uuid, uuid) from public, anon;
grant execute on function can_attach(uuid, uuid) to authenticated;

create policy visible on jrf_attachments for select to authenticated
  using (exists (select 1 from jrfs j where j.id = jrf_id));
create policy attach on jrf_attachments for insert to authenticated
  with check (uploaded_by = auth.uid() and can_attach(auth.uid(), jrf_id) and path like jrf_id::text || '/%');
grant select, insert on jrf_attachments to authenticated;
revoke all on jrf_attachments from anon;

-- Stamp the request's status at upload so the record shows at which step it came in.
create function attachment_stamp() returns trigger language plpgsql security definer set search_path = public as $$
begin
  select status into new.status_at_upload from jrfs where id = new.jrf_id;
  new.uploaded_by := auth.uid();
  new.uploaded_at := now();
  return new;
end $$;
revoke execute on function attachment_stamp() from public, anon, authenticated;
create trigger jrf_attachments_stamp before insert on jrf_attachments for each row execute function attachment_stamp();

-- Documents are never changed or deleted once registered.
create trigger jrf_attachments_append_only before update or delete on jrf_attachments
  for each row execute function no_change();

-- Storage: private bucket, 25 MB per file.
insert into storage.buckets (id, name, public, file_size_limit)
values ('jrf-files', 'jrf-files', false, 26214400)
on conflict (id) do nothing;

create policy jrf_files_read on storage.objects for select to authenticated
  using (bucket_id = 'jrf-files'
         and exists (select 1 from jrfs j where j.id::text = (storage.foldername(name))[1]));
create policy jrf_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'jrf-files'
              and can_attach(auth.uid(), ((storage.foldername(name))[1])::uuid));
