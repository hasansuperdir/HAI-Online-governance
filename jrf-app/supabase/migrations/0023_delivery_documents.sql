-- HAI Project Delivery, part 2: Document Control.
-- One register entry per document, separate revision records, review outcomes, and formal issues.
-- Review outcome, issue purpose and visibility are three separate fields.
-- Files live in the private bucket "delivery-docs" under <jrf id>/<document id>/<revision id>/<file name>
-- until the SharePoint connection is configured. Everything here is append-only.

create type doc_review_outcome as enum ('accepted', 'accepted_comments', 'revise_resubmit');
create type doc_issue_purpose as enum ('information', 'comment', 'approval', 'tender', 'construction', 'handover', 'record');
create type doc_visibility as enum ('project_team', 'shared_jrf');

create table delivery_documents (
  id uuid primary key default gen_random_uuid(),
  jrf_id uuid not null references delivery_projects (jrf_id),
  doc_no text not null check (length(btrim(doc_no)) between 1 and 60),
  title text not null check (length(btrim(title)) between 1 and 200),
  discipline text not null default '' check (length(discipline) <= 60),
  doc_type text not null default '' check (length(doc_type) <= 60),
  created_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  unique (jrf_id, doc_no)
);

create table delivery_doc_revisions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references delivery_documents (id),
  jrf_id uuid not null references delivery_projects (jrf_id),
  rev text not null check (rev ~ '^[A-Za-z0-9.\-]{1,10}$'),
  path text not null unique,
  file_name text not null check (length(file_name) between 1 and 255),
  size_bytes bigint not null default 0,
  note text not null default '' check (length(note) <= 2000),
  review_due date,
  submitted_by uuid references profiles (id),
  submitted_at timestamptz not null default now(),
  unique (document_id, rev)
);

create table delivery_doc_reviews (
  id bigint generated always as identity primary key,
  revision_id uuid not null unique references delivery_doc_revisions (id),
  jrf_id uuid not null references delivery_projects (jrf_id),
  outcome doc_review_outcome not null,
  comments text not null default '' check (length(comments) <= 4000),
  reviewer_id uuid references profiles (id),
  reviewed_at timestamptz not null default now()
);

create table delivery_doc_issues (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references delivery_doc_revisions (id),
  document_id uuid not null references delivery_documents (id),
  jrf_id uuid not null references delivery_projects (jrf_id),
  purpose doc_issue_purpose not null,
  visibility doc_visibility not null,
  recipients text not null check (length(btrim(recipients)) between 1 and 500),
  transmittal_ref text not null check (length(btrim(transmittal_ref)) between 1 and 60),
  issued_by uuid references profiles (id),
  issued_at timestamptz not null default now(),
  unique (transmittal_ref, revision_id)
);

create index on delivery_documents (jrf_id);
create index on delivery_doc_revisions (document_id, submitted_at desc);
create index on delivery_doc_issues (document_id, issued_at desc);

-- Nothing in Document Control is edited or removed once recorded.
create trigger delivery_documents_append_only before update or delete on delivery_documents for each row execute function no_change();
create trigger delivery_doc_revisions_append_only before update or delete on delivery_doc_revisions for each row execute function no_change();
create trigger delivery_doc_reviews_append_only before update or delete on delivery_doc_reviews for each row execute function no_change();
create trigger delivery_doc_issues_append_only before update or delete on delivery_doc_issues for each row execute function no_change();
create trigger delivery_documents_no_truncate before truncate on delivery_documents for each statement execute function no_truncate();
create trigger delivery_doc_revisions_no_truncate before truncate on delivery_doc_revisions for each statement execute function no_truncate();
create trigger delivery_doc_reviews_no_truncate before truncate on delivery_doc_reviews for each statement execute function no_truncate();
create trigger delivery_doc_issues_no_truncate before truncate on delivery_doc_issues for each statement execute function no_truncate();

-- The latest revision of a document (the only one that can be reviewed or issued).
create function doc_latest_revision(p_doc uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from delivery_doc_revisions where document_id = p_doc order by submitted_at desc, id desc limit 1;
$$;

create function delivery_doc_register_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform assert_can_act();
  if not delivery_can(auth.uid(), new.jrf_id, 'edit') then raise exception 'Only project members can register documents'; end if;
  new.doc_no := upper(btrim(new.doc_no));
  new.title := btrim(new.title);
  new.created_by := auth.uid();
  new.created_at := now();
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (new.jrf_id, auth.uid(), 'document_registered', jsonb_build_object('document_id', new.id, 'doc_no', new.doc_no, 'title', new.title));
  return new;
end $$;
create trigger delivery_documents_guard before insert on delivery_documents for each row execute function delivery_doc_register_guard();

create function delivery_doc_revision_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare d delivery_documents; prev uuid; prev_outcome doc_review_outcome;
begin
  perform assert_can_act();
  select * into d from delivery_documents where id = new.document_id;
  if not found then raise exception 'Document not found'; end if;
  new.jrf_id := d.jrf_id;
  if not delivery_can(auth.uid(), d.jrf_id, 'edit') then raise exception 'Only project members can submit revisions'; end if;
  if new.path not like d.jrf_id::text || '/' || d.id::text || '/' || new.id::text || '/%' then
    raise exception 'File path does not match the document';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'delivery-docs' and name = new.path) then
    raise exception 'Upload the file before submitting the revision';
  end if;
  -- A new revision may follow only once the previous one has a review outcome.
  prev := doc_latest_revision(d.id);
  if prev is not null then
    select outcome into prev_outcome from delivery_doc_reviews where revision_id = prev;
    if prev_outcome is null then raise exception 'The previous revision is still in review'; end if;
  end if;
  new.rev := upper(new.rev);
  new.submitted_by := auth.uid();
  new.submitted_at := now();
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (d.jrf_id, auth.uid(), 'revision_submitted', jsonb_build_object('document_id', d.id, 'doc_no', d.doc_no, 'rev', new.rev, 'revision_id', new.id));
  return new;
end $$;
create trigger delivery_doc_revisions_guard before insert on delivery_doc_revisions for each row execute function delivery_doc_revision_guard();

create function delivery_doc_review_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare r delivery_doc_revisions; d delivery_documents;
begin
  perform assert_can_act();
  select * into r from delivery_doc_revisions where id = new.revision_id;
  if not found then raise exception 'Revision not found'; end if;
  select * into d from delivery_documents where id = r.document_id;
  new.jrf_id := r.jrf_id;
  if not delivery_can(auth.uid(), r.jrf_id, 'review') then raise exception 'Only the project lead, a discipline lead or the document controller can record a review'; end if;
  if r.submitted_by = auth.uid() and not is_delivery_admin(auth.uid()) then raise exception 'You cannot review a revision you submitted'; end if;
  if doc_latest_revision(r.document_id) <> r.id then raise exception 'Only the latest revision can be reviewed'; end if;
  if new.outcome in ('accepted_comments', 'revise_resubmit') and length(btrim(new.comments)) = 0 then
    raise exception 'Comments are required for this outcome';
  end if;
  new.reviewer_id := auth.uid();
  new.reviewed_at := now();
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (r.jrf_id, auth.uid(), 'review_recorded', jsonb_build_object('document_id', d.id, 'doc_no', d.doc_no, 'rev', r.rev, 'outcome', new.outcome));
  return new;
end $$;
create trigger delivery_doc_reviews_guard before insert on delivery_doc_reviews for each row execute function delivery_doc_review_guard();

-- Formal issue. For approval, tender, construction, handover or record, the revision must be accepted.
-- Information or comment issues may go before acceptance. Revise and resubmit blocks every issue.
create function delivery_doc_issue_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare r delivery_doc_revisions; d delivery_documents; o doc_review_outcome;
begin
  perform assert_can_act();
  select * into r from delivery_doc_revisions where id = new.revision_id;
  if not found then raise exception 'Revision not found'; end if;
  select * into d from delivery_documents where id = r.document_id;
  new.document_id := d.id;
  new.jrf_id := d.jrf_id;
  if not delivery_can(auth.uid(), d.jrf_id, 'issue') then raise exception 'Only the project lead or the document controller can issue documents'; end if;
  if doc_latest_revision(d.id) <> r.id then raise exception 'Only the latest revision can be issued'; end if;
  select outcome into o from delivery_doc_reviews where revision_id = r.id;
  if o = 'revise_resubmit' then raise exception 'This revision was returned to revise and resubmit, so it cannot be issued'; end if;
  if new.purpose not in ('information', 'comment') and o is null then
    raise exception 'The revision must be accepted before it is issued for %', new.purpose;
  end if;
  new.transmittal_ref := upper(btrim(new.transmittal_ref));
  new.recipients := btrim(new.recipients);
  new.issued_by := auth.uid();
  new.issued_at := now();
  insert into delivery_log (jrf_id, actor_id, action, detail)
  values (d.jrf_id, auth.uid(), 'document_issued', jsonb_build_object('document_id', d.id, 'doc_no', d.doc_no, 'rev', r.rev,
          'purpose', new.purpose, 'visibility', new.visibility, 'transmittal_ref', new.transmittal_ref));
  return new;
end $$;
create trigger delivery_doc_issues_guard before insert on delivery_doc_issues for each row execute function delivery_doc_issue_guard();

-- Row checks run after the guards above have set jrf_id from the parent record.
-- Shared view: a revision issued with shared_jrf visibility is visible to anyone who can see the JRF.
create function doc_shared(p_revision uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from delivery_doc_issues i join jrfs j on j.id = i.jrf_id
                  where i.revision_id = p_revision and i.visibility = 'shared_jrf' and can_see_jrf(auth.uid(), j));
$$;
create function doc_any_shared(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from delivery_doc_issues i join jrfs j on j.id = i.jrf_id
                  where i.document_id = p_doc and i.visibility = 'shared_jrf' and can_see_jrf(auth.uid(), j));
$$;

alter table delivery_documents enable row level security;
alter table delivery_doc_revisions enable row level security;
alter table delivery_doc_reviews enable row level security;
alter table delivery_doc_issues enable row level security;

create policy read on delivery_documents for select to authenticated
  using (delivery_can(auth.uid(), jrf_id, 'view') or doc_any_shared(id));
create policy register on delivery_documents for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'edit'));

create policy read on delivery_doc_revisions for select to authenticated
  using (delivery_can(auth.uid(), jrf_id, 'view') or doc_shared(id));
create policy submit on delivery_doc_revisions for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'edit'));

-- Review comments stay inside the project team.
create policy read on delivery_doc_reviews for select to authenticated using (delivery_can(auth.uid(), jrf_id, 'view'));
create policy review on delivery_doc_reviews for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'review'));

create policy read on delivery_doc_issues for select to authenticated
  using (delivery_can(auth.uid(), jrf_id, 'view')
         or (visibility = 'shared_jrf' and exists (select 1 from jrfs j where j.id = jrf_id)));
create policy issue on delivery_doc_issues for insert to authenticated with check (delivery_can(auth.uid(), jrf_id, 'issue'));

grant select, insert on delivery_documents, delivery_doc_revisions, delivery_doc_reviews, delivery_doc_issues to authenticated;
revoke all on delivery_documents, delivery_doc_revisions, delivery_doc_reviews, delivery_doc_issues from anon;
revoke execute on function doc_latest_revision(uuid), doc_shared(uuid), doc_any_shared(uuid) from public, anon;
grant execute on function doc_latest_revision(uuid), doc_shared(uuid), doc_any_shared(uuid) to authenticated;
revoke execute on function delivery_doc_register_guard(), delivery_doc_revision_guard(), delivery_doc_review_guard(), delivery_doc_issue_guard()
  from public, anon, authenticated;

-- Storage: private bucket, 50 MB per file. Team members upload into their project folder.
-- Downloads: team members, or anyone who can see the JRF once that exact revision is issued to the shared JRF.
insert into storage.buckets (id, name, public, file_size_limit)
values ('delivery-docs', 'delivery-docs', false, 52428800)
on conflict (id) do nothing;

-- The project id from the first folder of a storage path, or null. Never raises, so it cannot
-- break reads of other buckets whatever order the policies are evaluated in.
create function delivery_folder_jrf(p_name text) returns uuid
language sql immutable set search_path = public as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then split_part(p_name, '/', 1)::uuid end;
$$;

create function delivery_file_readable(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from delivery_doc_revisions r where r.path = p_name
                   and (delivery_can(auth.uid(), r.jrf_id, 'view') or doc_shared(r.id)))
      or delivery_can(auth.uid(), delivery_folder_jrf(p_name), 'view');
$$;
revoke execute on function delivery_file_readable(text), delivery_folder_jrf(text) from public, anon;
grant execute on function delivery_file_readable(text), delivery_folder_jrf(text) to authenticated;

create policy delivery_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'delivery-docs' and delivery_file_readable(name));
create policy delivery_docs_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'delivery-docs'
              and delivery_can(auth.uid(), delivery_folder_jrf(name), 'edit')
              and can_act());

-- Document status per document for the register and the collapsed section line.
create view delivery_doc_status with (security_invoker = true) as
select d.id, d.jrf_id, d.doc_no, d.title, d.discipline, d.doc_type, d.created_at,
       r.id as revision_id, r.rev, r.file_name, r.path, r.submitted_at, r.review_due,
       v.outcome, v.reviewed_at,
       case when r.id is null then 'no_revision'
            when v.outcome is null then 'in_review'
            else v.outcome::text end as review_state,
       (r.id is not null and v.outcome is null and r.review_due is not null
        and r.review_due < (now() at time zone 'Asia/Qatar')::date) as review_overdue,
       i.purpose as last_purpose, i.visibility as last_visibility, i.transmittal_ref as last_transmittal, i.issued_at as last_issued_at,
       (select ir.rev from delivery_doc_revisions ir where ir.id = i.revision_id) as last_issued_rev
  from delivery_documents d
  left join lateral (select * from delivery_doc_revisions x where x.document_id = d.id order by x.submitted_at desc, x.id desc limit 1) r on true
  left join delivery_doc_reviews v on v.revision_id = r.id
  left join lateral (select * from delivery_doc_issues y where y.document_id = d.id order by y.issued_at desc limit 1) i on true;
grant select on delivery_doc_status to authenticated;
