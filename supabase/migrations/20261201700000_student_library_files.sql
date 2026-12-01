-- Personal library: students upload PDFs to a private bucket and read them inside the app.
-- Files live under library-files/<user_id>/<uuid>.pdf and are visible to their owner only.
-- No staff access by design (same privacy stance as chats).

-- ---------------------------------------------------------------------------
-- 1. Private bucket
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('library-files', 'library-files', false, 52428800, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- 2. Table
-- ---------------------------------------------------------------------------
create table if not exists public.library_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  author text check (author is null or char_length(author) <= 120),
  tag text check (tag is null or char_length(tag) <= 40),
  file_path text not null unique,
  file_size bigint not null check (file_size > 0),
  mime text not null default 'application/pdf' check (mime = 'application/pdf'),
  pages integer check (pages is null or pages > 0),
  last_page integer not null default 1 check (last_page >= 1),
  progress real not null default 0 check (progress >= 0 and progress <= 1),
  favourite boolean not null default false,
  last_opened_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists library_files_user_created_idx on public.library_files (user_id, created_at desc);

alter table public.library_files enable row level security;

drop policy if exists library_files_owner_select on public.library_files;
drop policy if exists library_files_owner_insert on public.library_files;
drop policy if exists library_files_owner_update on public.library_files;
drop policy if exists library_files_owner_delete on public.library_files;

create policy library_files_owner_select on public.library_files
  for select to authenticated using (user_id = (select auth.uid()));
create policy library_files_owner_insert on public.library_files
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy library_files_owner_update on public.library_files
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy library_files_owner_delete on public.library_files
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.library_files from anon, public;
grant select, insert, update, delete on public.library_files to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Limits: 50 MB per file (bucket), 100 files / 500 MB per student
-- ---------------------------------------------------------------------------

-- Used by the storage insert policy. Runs as the caller, so it only sees the caller's own objects.
create or replace function public.library_upload_allowed()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*) < 100 and coalesce(sum((o.metadata ->> 'size')::bigint), 0) < 524288000
    from storage.objects o
   where o.bucket_id = 'library-files'
     and (storage.foldername(o.name))[1] = (select auth.uid())::text;
$$;

revoke all on function public.library_upload_allowed() from public, anon;
grant execute on function public.library_upload_allowed() to authenticated;

create or replace function public.library_files_before_insert()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_size bigint;
  v_mime text;
  v_count integer;
  v_used bigint;
begin
  if new.file_path !~ ('^' || new.user_id::text || '/[0-9a-f-]{36}\.pdf$') then
    raise exception 'Invalid file path.' using errcode = '22023';
  end if;

  select (o.metadata ->> 'size')::bigint, o.metadata ->> 'mimetype'
    into v_size, v_mime
    from storage.objects o
   where o.bucket_id = 'library-files' and o.name = new.file_path;
  if not found or v_size is null then
    raise exception 'Upload the file first, then save it.' using errcode = 'P0001';
  end if;
  if coalesce(v_mime, 'application/pdf') <> 'application/pdf' then
    raise exception 'Only PDF files can be added to your library.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('library_files:' || new.user_id::text, 0));
  select count(*), coalesce(sum(f.file_size), 0) into v_count, v_used
    from public.library_files f
   where f.user_id = new.user_id;
  if v_count >= 100 then
    raise exception 'Your library is full (100 files). Delete a file to add another.' using errcode = 'P0001';
  end if;
  if v_used + v_size > 524288000 then
    raise exception 'Your library is full (500 MB). Delete a file to make space.' using errcode = 'P0001';
  end if;

  new.file_size := v_size;
  new.mime := 'application/pdf';
  new.title := btrim(new.title);
  new.last_page := 1;
  new.progress := 0;
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.library_files_before_update()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  new.user_id := old.user_id;
  new.file_path := old.file_path;
  new.file_size := old.file_size;
  new.mime := old.mime;
  new.created_at := old.created_at;
  new.title := btrim(new.title);
  if new.pages is not null and new.last_page > new.pages then
    new.last_page := new.pages;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.library_files_before_insert() from public, anon, authenticated;
revoke all on function public.library_files_before_update() from public, anon, authenticated;

drop trigger if exists library_files_before_insert on public.library_files;
create trigger library_files_before_insert
  before insert on public.library_files
  for each row execute function public.library_files_before_insert();

drop trigger if exists library_files_before_update on public.library_files;
create trigger library_files_before_update
  before update on public.library_files
  for each row execute function public.library_files_before_update();

-- ---------------------------------------------------------------------------
-- 4. Storage policies: owner-only, first folder must be the caller's id
-- ---------------------------------------------------------------------------
drop policy if exists library_files_storage_select on storage.objects;
drop policy if exists library_files_storage_insert on storage.objects;
drop policy if exists library_files_storage_update on storage.objects;
drop policy if exists library_files_storage_delete on storage.objects;

create policy library_files_storage_select on storage.objects
  for select to authenticated
  using (bucket_id = 'library-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy library_files_storage_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'library-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and lower(storage.extension(name)) = 'pdf'
    and public.library_upload_allowed()
  );

create policy library_files_storage_update on storage.objects
  for update to authenticated
  using (bucket_id = 'library-files' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (
    bucket_id = 'library-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and lower(storage.extension(name)) = 'pdf'
  );

create policy library_files_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'library-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- 5. RPCs
-- ---------------------------------------------------------------------------

-- Storage actually used by the caller (includes files not yet saved).
create or replace function public.library_quota()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'used_files', count(*),
    'used_bytes', coalesce(sum((o.metadata ->> 'size')::bigint), 0),
    'max_files', 100,
    'max_bytes', 524288000,
    'max_file_bytes', 52428800
  )
    from storage.objects o
   where o.bucket_id = 'library-files'
     and (storage.foldername(o.name))[1] = (select auth.uid())::text;
$$;

-- Removes the row and returns the object path; the app then removes the object through the
-- Storage API (SQL cannot delete storage objects). Anything left behind shows up in
-- my_library_orphans() and is removed the next time the library opens.
create or replace function public.delete_library_item(p_id uuid)
returns text
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_path text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  delete from public.library_files f
   where f.id = p_id and f.user_id = auth.uid()
  returning f.file_path into v_path;
  if v_path is null then raise exception 'File not found.'; end if;
  return v_path;
end;
$$;

-- The caller's objects with no library row (failed saves, interrupted deletes). Objects younger
-- than an hour are skipped so an upload in progress is never touched.
create or replace function public.my_library_orphans()
returns setof text
language sql
stable
security invoker
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'library-files'
     and (storage.foldername(o.name))[1] = (select auth.uid())::text
     and o.created_at < now() - interval '1 hour'
     and not exists (select 1 from public.library_files f where f.file_path = o.name)
   limit 200;
$$;

-- Server-side sweep (service role, e.g. a cron or edge function using the Storage API).
create or replace function public.library_orphan_objects(p_older_than interval default interval '1 day')
returns table (name text, owner_id text, size bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select o.name, o.owner_id, (o.metadata ->> 'size')::bigint
    from storage.objects o
   where o.bucket_id = 'library-files'
     and o.created_at < now() - p_older_than
     and not exists (select 1 from public.library_files f where f.file_path = o.name)
   order by o.created_at
   limit 1000;
$$;

revoke all on function public.library_quota() from public, anon;
revoke all on function public.delete_library_item(uuid) from public, anon;
revoke all on function public.my_library_orphans() from public, anon;
revoke all on function public.library_orphan_objects(interval) from public, anon, authenticated;
grant execute on function public.library_quota() to authenticated;
grant execute on function public.delete_library_item(uuid) to authenticated;
grant execute on function public.my_library_orphans() to authenticated;
grant execute on function public.library_orphan_objects(interval) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Account deletion also clears library rows (the app removes the objects first).
-- ---------------------------------------------------------------------------
create or replace function public.delete_my_account(p_confirm text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_blockers text[];
  t text;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_confirm is distinct from 'DELETE' then raise exception 'Type DELETE to confirm.'; end if;
  v_blockers := public._account_blockers(v_uid);
  if array_length(v_blockers, 1) > 0 then raise exception '%', v_blockers[1]; end if;

  -- personal details
  update public.profiles
     set full_name = 'Deleted user', first_name = null, last_name = null, preferred_name = null,
         phone = null, avatar_url = null, date_of_birth = null,
         location_label = null, location_lat = null, location_lng = null, updated_at = now()
   where id = v_uid;

  foreach t in array array['student_profiles', 'device_push_tokens', 'user_call_settings', 'notifications', 'study_sessions', 'study_locks', 'user_payout_accounts', 'business_members', 'library_files'] loop
    if to_regclass('public.' || t) is not null then
      execute format('delete from public.%I where user_id = $1', t) using v_uid;
    end if;
  end loop;

  -- businesses and listings they own go offline
  update public.business_profiles
     set is_active = false, accepting_orders = false, phone = null, email = null, whatsapp = null, updated_at = now()
   where owner_user_id = v_uid;
  update public.marketplace_listings set status = 'removed', updated_at = now() where seller_user_id = v_uid and status = 'active';

  -- sign-in: ban, free the email, drop sessions
  update auth.users
     set email = 'deleted+' || v_uid::text || '@deleted.campusos.invalid',
         phone = null,
         raw_user_meta_data = '{}'::jsonb,
         encrypted_password = '',
         banned_until = 'infinity',
         updated_at = now()
   where id = v_uid;
  delete from auth.identities where user_id = v_uid;
  delete from auth.sessions where user_id = v_uid;
end;
$$;

revoke all on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;
