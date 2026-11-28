-- School authority access requests: a school authority signs up, tells CampusOS which school
-- (with the school's official email), and waits on a "pending" page until staff link the account.

create table if not exists public.school_access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  institution_id uuid references public.institutions(id) on delete set null,
  school_name text not null check (char_length(trim(school_name)) between 3 and 160),
  school_email text not null check (school_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  contact_email text not null check (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  full_name text not null check (char_length(trim(full_name)) between 2 and 120),
  title text,
  phone text,
  note text check (note is null or char_length(note) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists school_access_requests_user_idx on public.school_access_requests (user_id, created_at desc);
create index if not exists school_access_requests_status_idx on public.school_access_requests (status, created_at desc);

alter table public.school_access_requests enable row level security;
drop policy if exists "school requests read" on public.school_access_requests;
create policy "school requests read" on public.school_access_requests
  for select using (user_id = auth.uid() or public.is_staff());
revoke all on public.school_access_requests from anon, authenticated;
grant select on public.school_access_requests to authenticated;
grant all on public.school_access_requests to service_role;

-- Tell every admin/moderator about something that needs them (shown in the portal).
create or replace function public._notify_portal_staff(p_title text, p_body text, p_link text)
returns void
language sql security definer set search_path = public
as $$
  insert into public.notifications (user_id, title, body, link, app_audience, category)
  select distinct r.user_id, p_title, p_body, p_link, 'business', 'general'
  from public.user_roles r
  where r.role in ('admin'::public.app_role, 'moderator'::public.app_role);
$$;
revoke all on function public._notify_portal_staff(text, text, text) from public, anon, authenticated;

create or replace function public.submit_school_access_request(
  p_school_name text,
  p_school_email text,
  p_contact_email text,
  p_full_name text,
  p_title text default null,
  p_phone text default null,
  p_note text default null,
  p_institution uuid default null
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  rid uuid;
begin
  if me is null then raise exception 'Not authenticated'; end if;
  if exists (select 1 from public.school_authority_profiles where user_id = me) then
    raise exception 'Your account is already linked to a school.';
  end if;
  if exists (select 1 from public.business_profiles bp where bp.owner_user_id = me)
     or exists (select 1 from public.business_applications ba where ba.user_id = me and ba.status <> 'rejected') then
    raise exception 'Business accounts cannot also be school authorities. Use another email.';
  end if;
  if exists (select 1 from public.lecturer_profiles lp where lp.user_id = me) then
    raise exception 'Lecturer accounts cannot also be school authorities. Use another email.';
  end if;
  if exists (select 1 from public.school_access_requests where user_id = me and status = 'pending') then
    raise exception 'You already have a request waiting for review.';
  end if;
  if split_part(lower(trim(p_school_email)), '@', 2) in ('gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com') then
    raise exception 'Use your school''s official email address, not a personal one.';
  end if;

  insert into public.school_access_requests
    (user_id, institution_id, school_name, school_email, contact_email, full_name, title, phone, note)
  values
    (me, p_institution, trim(p_school_name), lower(trim(p_school_email)), lower(trim(p_contact_email)), trim(p_full_name),
     nullif(trim(coalesce(p_title, '')), ''), nullif(trim(coalesce(p_phone, '')), ''), nullif(trim(coalesce(p_note, '')), ''))
  returning id into rid;

  perform public._notify_portal_staff('New school authority request',
    trim(p_full_name) || ' asked to manage ' || trim(p_school_name) || ' (' || lower(trim(p_school_email)) || ').',
    '/admin/schools');
  return rid;
end;
$$;

create or replace function public.reject_school_access_request(p_id uuid, p_note text)
returns void
language plpgsql security definer set search_path = public
as $$
declare r public.school_access_requests;
begin
  if not public.is_staff() then raise exception 'Only CampusOS staff can review requests'; end if;
  update public.school_access_requests
     set status = 'rejected', review_note = nullif(trim(coalesce(p_note, '')), ''), reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
   where id = p_id and status = 'pending' returning * into r;
  if not found then raise exception 'Request not found or already reviewed'; end if;
  insert into public.notifications (user_id, title, body, link, app_audience, category)
  values (r.user_id, 'School request not approved',
          coalesce(r.review_note, 'We could not confirm your school details. Contact support with your official school email.'),
          '/dashboard', 'business', 'general');
end;
$$;

-- Linking an authority approves their open request automatically.
create or replace function public.school_request_approved_on_link()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.school_access_requests
     set status = 'approved', institution_id = new.institution_id, reviewed_at = now(), reviewed_by = auth.uid(), updated_at = now()
   where user_id = new.user_id and status = 'pending';
  insert into public.notifications (user_id, title, body, link, app_audience, category)
  select new.user_id, 'Your school access is approved', 'Open the portal to verify students and manage your school.', '/dashboard', 'business', 'general'
  where exists (select 1 from public.school_access_requests where user_id = new.user_id and status = 'approved');
  return new;
end;
$$;
drop trigger if exists school_authority_request_approved on public.school_authority_profiles;
create trigger school_authority_request_approved after insert on public.school_authority_profiles
  for each row execute function public.school_request_approved_on_link();

-- Lecturers: tell staff when a school isn't registered yet and the school authority can't see the application.
create or replace function public.notify_lecturer_app_staff()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.school_authority_profiles sap where sap.institution_id = new.institution_id) then
    perform public._notify_portal_staff('Lecturer waiting, school has no authority',
      coalesce(new.full_name, 'A lecturer') || ' applied, but no school authority is linked to review it.', '/admin/lecturers');
  end if;
  return new;
end;
$$;
drop trigger if exists lecturer_app_staff_notify on public.lecturer_applications;
create trigger lecturer_app_staff_notify after insert on public.lecturer_applications
  for each row execute function public.notify_lecturer_app_staff();

revoke all on function public.submit_school_access_request(text, text, text, text, text, text, text, uuid) from public, anon;
revoke all on function public.reject_school_access_request(uuid, text) from public, anon;
grant execute on function public.submit_school_access_request(text, text, text, text, text, text, text, uuid) to authenticated, service_role;
grant execute on function public.reject_school_access_request(uuid, text) to authenticated, service_role;
