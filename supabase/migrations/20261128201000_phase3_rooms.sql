-- Phase 3: tutors and rooms
-- Rooms are run by tutors (business_type = 'tutor') who pay the CampusOS plan. Students join free or paid
-- rooms. CampusOS takes room_share_pct (0%) of room payments. Room money sits as "pending" for a few hours
-- (refund window) and then lands in the tutor's balance.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
insert into public.platform_settings (key, value, description) values
  ('room_share_pct', '0'::jsonb, 'Percent of each room payment CampusOS keeps (0 = tutors keep everything)'),
  ('room_release_hours', '48'::jsonb, 'Hours a room payment stays pending before it reaches the tutor balance'),
  ('room_refund_hours', '24'::jsonb, 'Hours after paying that a student may ask for a refund if they have not attended'),
  ('room_min_price', '500'::jsonb, 'Smallest monthly price for a paid room (naira)'),
  ('room_max_price', '50000'::jsonb, 'Largest monthly price for a room (naira)'),
  ('room_grace_days', '3'::jsonb, 'Days a late renewal can still be paid before the seat is released'),
  ('room_max_per_tutor', '20'::jsonb, 'Most active rooms one tutor can run')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.business_profiles(id) on delete cascade,
  slug text not null unique,
  invite_code text not null unique,
  title text not null check (char_length(title) between 4 and 90),
  summary text not null default '' check (char_length(summary) <= 280),
  description text not null default '',
  cover_url text,
  category text not null default 'course' check (category in ('exam_prep', 'course', 'skill', 'language', 'career', 'other')),
  subject text,
  topics text[] not null default '{}',
  format text not null default 'live' check (format in ('live', 'chat_only', 'mixed')),
  audience_type text not null default 'everyone' check (audience_type in ('everyone', 'school', 'campus', 'department', 'level', 'prep')),
  institution_id uuid references public.institutions(id) on delete set null,
  campus_id uuid references public.campuses(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  level text,
  allow_prep boolean not null default true,
  billing text not null default 'free' check (billing in ('free', 'monthly')),
  price numeric not null default 0 check (price >= 0),
  capacity integer check (capacity is null or capacity between 2 and 5000),
  rules text not null default '',
  chat_policy text not null default 'all' check (chat_policy in ('all', 'admins')),
  files_policy text not null default 'admins' check (files_policy in ('all', 'admins')),
  status text not null default 'draft' check (status in ('draft', 'published', 'paused', 'closed')),
  paused_reason text check (paused_reason in ('plan', 'owner', 'staff')),
  featured_until timestamptz,
  member_count integer not null default 0,
  rating_avg numeric(3, 2) not null default 0,
  rating_count integer not null default 0,
  conversation_id uuid references public.conversations(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((billing = 'free' and price = 0) or (billing = 'monthly' and price > 0))
);
create index if not exists rooms_status_idx on public.rooms (status, published_at desc);
create index if not exists rooms_business_idx on public.rooms (business_id);
create index if not exists rooms_featured_idx on public.rooms (featured_until) where featured_until is not null;

create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  status text not null default 'active' check (status in ('active', 'waitlist', 'left', 'removed', 'banned', 'expired')),
  offer_until timestamptz,
  joined_at timestamptz not null default now(),
  last_attended_at timestamptz,
  primary key (room_id, user_id)
);
create index if not exists room_members_user_idx on public.room_members (user_id, status);

create table if not exists public.room_schedule (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  title text not null default 'Class',
  weekday smallint check (weekday between 0 and 6),
  on_date date,
  start_time time not null,
  duration_min integer not null default 60 check (duration_min between 10 and 360),
  mode text not null default 'video' check (mode in ('voice', 'video')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check ((weekday is not null) <> (on_date is not null))
);
create index if not exists room_schedule_room_idx on public.room_schedule (room_id);

create table if not exists public.room_sessions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  schedule_id uuid references public.room_schedule(id) on delete set null,
  title text not null,
  mode text not null default 'video' check (mode in ('voice', 'video')),
  scheduled_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'ended', 'cancelled')),
  room_name text not null default replace(gen_random_uuid()::text, '-', ''),
  join_url text,
  started_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  ended_at timestamptz,
  notes text,
  reminder_sent boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists room_sessions_slot_idx on public.room_sessions (schedule_id, scheduled_at) where schedule_id is not null;
create index if not exists room_sessions_room_idx on public.room_sessions (room_id, scheduled_at);
create index if not exists room_sessions_due_idx on public.room_sessions (scheduled_at) where status = 'scheduled';

create table if not exists public.room_session_attendance (
  session_id uuid not null references public.room_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index if not exists room_attendance_room_user_idx on public.room_session_attendance (room_id, user_id);

create table if not exists public.room_subscriptions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  price numeric not null default 0,
  status text not null default 'active' check (status in ('active', 'past_due', 'cancelled', 'expired', 'refunded')),
  started_at timestamptz not null default now(),
  current_period_end timestamptz,
  auto_renew boolean not null default true,
  reminded_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists room_subscriptions_one_live_idx on public.room_subscriptions (room_id, user_id) where status in ('active', 'past_due');
create index if not exists room_subscriptions_due_idx on public.room_subscriptions (current_period_end) where status in ('active', 'past_due');

create table if not exists public.room_payments (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  subscription_id uuid references public.room_subscriptions(id) on delete set null,
  business_id uuid not null references public.business_profiles(id) on delete cascade,
  payer_id uuid not null references auth.users(id) on delete cascade,
  amount numeric not null check (amount > 0),
  kind text not null default 'join' check (kind in ('join', 'renew')),
  status text not null default 'pending' check (status in ('pending', 'released', 'refunded')),
  reference text not null unique,
  release_at timestamptz not null,
  released_at timestamptz,
  refund_reason text,
  created_at timestamptz not null default now()
);
create index if not exists room_payments_business_idx on public.room_payments (business_id, status);
create index if not exists room_payments_due_idx on public.room_payments (release_at) where status = 'pending';

create table if not exists public.room_files (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  uploader_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  path text not null,
  mime text,
  size_bytes bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists room_files_room_idx on public.room_files (room_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_room_member(p_room uuid, p_user uuid default auth.uid())
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.room_members m where m.room_id = p_room and m.user_id = p_user and m.status = 'active');
$$;

create or replace function public.can_manage_room(p_room uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.is_staff()
      or exists (select 1 from public.rooms r where r.id = p_room and public.can_manage_business(r.business_id))
      or exists (select 1 from public.room_members m where m.room_id = p_room and m.user_id = auth.uid() and m.status = 'active' and m.role in ('owner', 'admin'));
$$;

create or replace function public.tutor_plan_ok(p_business uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.business_plan_active(p_business) or public.business_plan_grace_ok(p_business);
$$;

-- Null when the person may join, otherwise a short reason.
create or replace function public.room_audience_problem(r public.rooms, p_user uuid)
returns text
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_kind text;
  cm public.campus_memberships;
begin
  select kind into v_kind from public.student_profiles where user_id = p_user;
  if r.audience_type = 'prep' then
    return case when v_kind = 'exam_prep' then null else 'This room is for exam-prep students' end;
  end if;
  if v_kind = 'exam_prep' and not r.allow_prep and r.audience_type = 'everyone' then
    return 'This room is for students of a school';
  end if;
  if r.audience_type = 'everyone' then return null; end if;
  select * into cm from public.campus_memberships where user_id = p_user and is_primary order by created_at desc limit 1;
  if not found then return 'This room is for students of a specific school'; end if;
  if r.audience_type = 'school' then
    return case when cm.institution_id = r.institution_id then null else 'This room is for another school' end;
  elsif r.audience_type = 'campus' then
    return case when cm.campus_id = r.campus_id then null else 'This room is for another campus' end;
  elsif r.audience_type = 'department' then
    return case when cm.department_id = r.department_id then null else 'This room is for another department' end;
  elsif r.audience_type = 'level' then
    if cm.institution_id is distinct from r.institution_id then return 'This room is for another school'; end if;
    if r.department_id is not null and cm.department_id is distinct from r.department_id then return 'This room is for another department'; end if;
    return case when public.level_digits(cm.year_of_study) = public.level_digits(r.level) then null else 'This room is for ' || r.level || ' level' end;
  end if;
  return null;
end;
$$;

create or replace function public._slugify(p_text text)
returns text
language sql immutable
as $$
  select coalesce(nullif(trim(both '-' from lower(regexp_replace(coalesce(p_text, ''), '[^a-zA-Z0-9]+', '-', 'g'))), ''), 'room');
$$;

-- ---------------------------------------------------------------------------
-- Row level security: reads only; every write goes through the functions below
-- ---------------------------------------------------------------------------
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_schedule enable row level security;
alter table public.room_sessions enable row level security;
alter table public.room_session_attendance enable row level security;
alter table public.room_subscriptions enable row level security;
alter table public.room_payments enable row level security;
alter table public.room_files enable row level security;

revoke all on public.rooms, public.room_members, public.room_schedule, public.room_sessions,
  public.room_session_attendance, public.room_subscriptions, public.room_payments, public.room_files from anon, authenticated;
grant select on public.rooms, public.room_members, public.room_schedule, public.room_sessions,
  public.room_session_attendance, public.room_subscriptions, public.room_payments, public.room_files to authenticated;
grant all on public.rooms, public.room_members, public.room_schedule, public.room_sessions,
  public.room_session_attendance, public.room_subscriptions, public.room_payments, public.room_files to service_role;

drop policy if exists rooms_read on public.rooms;
create policy rooms_read on public.rooms for select to authenticated
  using (status in ('published', 'paused') or public.can_manage_room(id) or public.is_room_member(id));

drop policy if exists room_members_read on public.room_members;
create policy room_members_read on public.room_members for select to authenticated
  using (user_id = auth.uid() or public.is_room_member(room_id) or public.can_manage_room(room_id));

drop policy if exists room_schedule_read on public.room_schedule;
create policy room_schedule_read on public.room_schedule for select to authenticated
  using (exists (select 1 from public.rooms r where r.id = room_id and r.status in ('published', 'paused')) or public.can_manage_room(room_id));

drop policy if exists room_sessions_read on public.room_sessions;
create policy room_sessions_read on public.room_sessions for select to authenticated
  using (exists (select 1 from public.rooms r where r.id = room_id and r.status in ('published', 'paused')) or public.can_manage_room(room_id) or public.is_room_member(room_id));

drop policy if exists room_attendance_read on public.room_session_attendance;
create policy room_attendance_read on public.room_session_attendance for select to authenticated
  using (user_id = auth.uid() or public.can_manage_room(room_id));

drop policy if exists room_subscriptions_read on public.room_subscriptions;
create policy room_subscriptions_read on public.room_subscriptions for select to authenticated
  using (user_id = auth.uid() or public.can_manage_room(room_id));

drop policy if exists room_payments_read on public.room_payments;
create policy room_payments_read on public.room_payments for select to authenticated
  using (payer_id = auth.uid() or public.can_manage_business(business_id) or public.is_staff());

drop policy if exists room_files_read on public.room_files;
create policy room_files_read on public.room_files for select to authenticated
  using (public.is_room_member(room_id) or public.can_manage_room(room_id));

-- Live updates for sessions (start/end) and the member list.
do $$
begin
  begin alter publication supabase_realtime add table public.room_sessions; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.room_members; exception when duplicate_object then null; end;
end $$;
alter table public.room_members replica identity full;

-- ---------------------------------------------------------------------------
-- Keep the room chat and counters in step with membership
-- ---------------------------------------------------------------------------
create or replace function public.room_offer_seat(p_room uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  r public.rooms;
  nxt public.room_members;
begin
  select * into r from public.rooms where id = p_room;
  if not found or r.capacity is null or r.status <> 'published' or r.member_count >= r.capacity then return; end if;
  -- One open offer per free seat.
  if (select count(*) from public.room_members m where m.room_id = p_room and m.status = 'waitlist' and m.offer_until > now()) >= r.capacity - r.member_count then
    return;
  end if;
  select * into nxt from public.room_members m
   where m.room_id = p_room and m.status = 'waitlist' and (m.offer_until is null or m.offer_until <= now())
   order by m.joined_at limit 1;
  if not found then return; end if;
  update public.room_members set offer_until = now() + interval '1 hour' where room_id = p_room and user_id = nxt.user_id;
  perform public.notify_user(nxt.user_id, 'A seat opened in ' || r.title, 'Join within an hour to keep your place.', '/rooms/' || p_room);
end;
$$;
revoke execute on function public.room_offer_seat(uuid) from public, anon, authenticated;

create or replace function public.room_members_sync()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_room uuid := case when tg_op = 'DELETE' then old.room_id else new.room_id end;
  v_user uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  v_conv uuid;
  v_status text := case when tg_op = 'DELETE' then null else new.status end;
  v_was_active boolean := case when tg_op = 'INSERT' then false else old.status = 'active' end;
begin
  select conversation_id into v_conv from public.rooms where id = v_room;
  if v_conv is not null then
    if v_status = 'active' then
      insert into public.conversation_participants (conversation_id, user_id, role, last_read_at)
      values (v_conv, v_user, case when new.role in ('owner', 'admin') then 'admin' else 'member' end, now())
      on conflict (conversation_id, user_id) do update
        set role = excluded.role, archived = false;
    else
      delete from public.conversation_participants where conversation_id = v_conv and user_id = v_user;
    end if;
  end if;
  update public.rooms r set member_count = (
    select count(*) from public.room_members m where m.room_id = v_room and m.status = 'active' and m.role = 'member'
  ) where r.id = v_room;
  if v_was_active and coalesce(v_status, 'deleted') <> 'active' then
    perform public.room_offer_seat(v_room);
  end if;
  return null;
end;
$$;
drop trigger if exists room_members_sync on public.room_members;
create trigger room_members_sync after insert or delete or update of status, role on public.room_members
  for each row execute function public.room_members_sync();

create or replace function public.rooms_sync_chat()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.conversation_id is not null then
    update public.conversations set subject = new.title, send_policy = new.chat_policy where id = new.conversation_id;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists rooms_sync_chat on public.rooms;
create trigger rooms_sync_chat before update on public.rooms
  for each row execute function public.rooms_sync_chat();

-- ---------------------------------------------------------------------------
-- Tutor: create and edit rooms
-- ---------------------------------------------------------------------------
create or replace function public.save_room(p_room uuid, p_business uuid, p jsonb)
returns public.rooms
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  biz public.business_profiles;
  r public.rooms;
  v_title text := trim(coalesce(p ->> 'title', ''));
  v_billing text := coalesce(p ->> 'billing', 'free');
  v_price numeric := coalesce(nullif(p ->> 'price', '')::numeric, 0);
  v_status text := coalesce(p ->> 'status', 'draft');
  v_aud text := coalesce(p ->> 'audience_type', 'everyone');
  v_conv uuid;
  v_topics text[];
  v_active int;
  min_price numeric := public.setting_num('room_min_price', 500);
  max_price numeric := public.setting_num('room_max_price', 50000);
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_room is not null then
    select * into r from public.rooms where id = p_room for update;
    if not found then raise exception 'Room not found'; end if;
    p_business := r.business_id;
  end if;
  select * into biz from public.business_profiles where id = p_business;
  if not found or biz.business_type::text <> 'tutor' then raise exception 'Only tutor accounts can run rooms'; end if;
  if not public.can_manage_business(p_business) then raise exception 'Not allowed'; end if;
  if char_length(v_title) < 4 then raise exception 'Give the room a title (at least 4 characters)'; end if;
  if v_billing not in ('free', 'monthly') then raise exception 'Choose free or monthly'; end if;
  if v_billing = 'free' then v_price := 0; end if;
  if v_billing = 'monthly' and (v_price < min_price or v_price > max_price) then
    raise exception 'A paid room costs between ₦% and ₦% a month', min_price, max_price;
  end if;
  if v_status not in ('draft', 'published') then raise exception 'Invalid status'; end if;
  if v_aud = 'school' and nullif(p ->> 'institution_id', '') is null then raise exception 'Choose the school'; end if;
  if v_aud = 'campus' and nullif(p ->> 'campus_id', '') is null then raise exception 'Choose the campus'; end if;
  if v_aud = 'department' and nullif(p ->> 'department_id', '') is null then raise exception 'Choose the department'; end if;
  if v_aud = 'level' and (nullif(p ->> 'institution_id', '') is null or nullif(p ->> 'level', '') is null) then
    raise exception 'Choose the school and level';
  end if;
  if v_status = 'published' then
    if not public.tutor_plan_ok(p_business) then
      raise exception 'Pay your CampusOS plan to publish rooms';
    end if;
    select count(*) into v_active from public.rooms x where x.business_id = p_business and x.status = 'published' and x.id is distinct from p_room;
    if v_active >= public.setting_num('room_max_per_tutor', 20) then raise exception 'You have reached the limit of active rooms'; end if;
  end if;
  v_topics := coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'topics', '[]'::jsonb))), '{}');

  if p_room is null then
    insert into public.conversations (kind, subject, created_by, send_policy)
    values ('room', v_title, me, coalesce(p ->> 'chat_policy', 'all')) returning id into v_conv;
    insert into public.rooms (
      business_id, slug, invite_code, title, summary, description, cover_url, category, subject, topics, format,
      audience_type, institution_id, campus_id, department_id, level, allow_prep, billing, price, capacity, rules,
      chat_policy, files_policy, status, conversation_id, published_at
    ) values (
      p_business, public._slugify(v_title) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6),
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
      v_title, coalesce(p ->> 'summary', ''), coalesce(p ->> 'description', ''), nullif(p ->> 'cover_url', ''),
      coalesce(p ->> 'category', 'course'), nullif(p ->> 'subject', ''), v_topics, coalesce(p ->> 'format', 'live'),
      v_aud, nullif(p ->> 'institution_id', '')::uuid, nullif(p ->> 'campus_id', '')::uuid,
      nullif(p ->> 'department_id', '')::uuid, nullif(p ->> 'level', ''), coalesce((p ->> 'allow_prep')::boolean, true),
      v_billing, v_price, nullif(p ->> 'capacity', '')::int, coalesce(p ->> 'rules', ''),
      coalesce(p ->> 'chat_policy', 'all'), coalesce(p ->> 'files_policy', 'admins'), v_status, v_conv,
      case when v_status = 'published' then now() end
    ) returning * into r;
    insert into public.room_members (room_id, user_id, role, status) values (r.id, biz.owner_user_id, 'owner', 'active')
      on conflict (room_id, user_id) do update set role = 'owner', status = 'active';
  else
    update public.rooms set
      title = v_title,
      summary = coalesce(p ->> 'summary', summary),
      description = coalesce(p ->> 'description', description),
      cover_url = case when p ? 'cover_url' then nullif(p ->> 'cover_url', '') else cover_url end,
      category = coalesce(p ->> 'category', category),
      subject = case when p ? 'subject' then nullif(p ->> 'subject', '') else subject end,
      topics = case when p ? 'topics' then v_topics else topics end,
      format = coalesce(p ->> 'format', format),
      audience_type = v_aud,
      institution_id = case when p ? 'institution_id' then nullif(p ->> 'institution_id', '')::uuid else institution_id end,
      campus_id = case when p ? 'campus_id' then nullif(p ->> 'campus_id', '')::uuid else campus_id end,
      department_id = case when p ? 'department_id' then nullif(p ->> 'department_id', '')::uuid else department_id end,
      level = case when p ? 'level' then nullif(p ->> 'level', '') else level end,
      allow_prep = coalesce((p ->> 'allow_prep')::boolean, allow_prep),
      billing = v_billing,
      price = v_price,
      capacity = case when p ? 'capacity' then nullif(p ->> 'capacity', '')::int else capacity end,
      rules = coalesce(p ->> 'rules', rules),
      chat_policy = coalesce(p ->> 'chat_policy', chat_policy),
      files_policy = coalesce(p ->> 'files_policy', files_policy),
      status = case
        when status in ('paused', 'closed') and v_status = 'published' then status
        else v_status end,
      published_at = case when v_status = 'published' and published_at is null then now() else published_at end
    where id = p_room returning * into r;
  end if;
  return r;
end;
$$;

create or replace function public.set_room_status(p_room uuid, p_status text)
returns public.rooms
language plpgsql security definer
set search_path = public
as $$
declare
  r public.rooms;
begin
  select * into r from public.rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if not (public.can_manage_business(r.business_id) or public.is_staff()) then raise exception 'Not allowed'; end if;
  if p_status not in ('published', 'paused', 'closed') then raise exception 'Invalid status'; end if;
  if p_status = 'published' and not public.tutor_plan_ok(r.business_id) then
    raise exception 'Pay your CampusOS plan to open rooms';
  end if;
  update public.rooms set
    status = p_status,
    paused_reason = case when p_status = 'paused' then (case when public.is_staff() and not public.can_manage_business(r.business_id) then 'staff' else 'owner' end) else null end,
    published_at = coalesce(published_at, case when p_status = 'published' then now() end)
  where id = p_room returning * into r;
  if p_status = 'closed' then
    update public.room_subscriptions set status = 'cancelled', auto_renew = false, cancelled_at = now()
     where room_id = p_room and status in ('active', 'past_due');
  end if;
  return r;
end;
$$;

create or replace function public.save_room_schedule(p_room uuid, p_slots jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  s jsonb;
begin
  if not public.can_manage_room(p_room) then raise exception 'Not allowed'; end if;
  delete from public.room_schedule where room_id = p_room;
  for s in select value from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
    insert into public.room_schedule (room_id, title, weekday, on_date, start_time, duration_min, mode)
    values (
      p_room, coalesce(nullif(s ->> 'title', ''), 'Class'),
      nullif(s ->> 'weekday', '')::smallint, nullif(s ->> 'on_date', '')::date,
      (s ->> 'start_time')::time, coalesce(nullif(s ->> 'duration_min', '')::int, 60),
      coalesce(nullif(s ->> 'mode', ''), 'video')
    );
  end loop;
  perform public.room_generate_sessions();
end;
$$;

-- ---------------------------------------------------------------------------
-- Students: join, leave, renew, refund
-- ---------------------------------------------------------------------------
create or replace function public._room_credit_tutor(p_room public.rooms, p_sub uuid, p_payer uuid, p_amount numeric, p_kind text, p_ref text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.room_payments (room_id, subscription_id, business_id, payer_id, amount, kind, reference, release_at)
  values (p_room.id, p_sub, p_room.business_id, p_payer, p_amount, p_kind, p_ref,
          now() + make_interval(hours => public.setting_num('room_release_hours', 48)::int))
  on conflict (reference) do nothing;
end;
$$;
revoke execute on function public._room_credit_tutor(public.rooms, uuid, uuid, numeric, text, text) from public, anon, authenticated;

create or replace function public.room_join(p_room uuid, p_pin text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  r public.rooms;
  mem public.room_members;
  biz public.business_profiles;
  problem text;
  pin jsonb;
  v_price numeric;
  sub_id uuid;
  has_offer boolean;
  my_name text;
begin
  if me is null then raise exception 'Sign in to join'; end if;
  select * into r from public.rooms where id = p_room for update;
  if not found or r.status <> 'published' then raise exception 'This room is not open right now'; end if;
  select * into biz from public.business_profiles where id = r.business_id;
  if biz.owner_user_id = me then raise exception 'You run this room'; end if;
  select * into mem from public.room_members where room_id = p_room and user_id = me;
  if found and mem.status = 'active' then return jsonb_build_object('status', 'joined'); end if;
  if found and mem.status = 'banned' then raise exception 'You cannot join this room'; end if;
  problem := public.room_audience_problem(r, me);
  if problem is not null then raise exception '%', problem; end if;
  if not public.tutor_plan_ok(r.business_id) then raise exception 'This room is paused by the tutor'; end if;

  has_offer := found and mem.status = 'waitlist' and mem.offer_until is not null and mem.offer_until > now();
  if r.capacity is not null and r.member_count >= r.capacity and not has_offer then
    insert into public.room_members (room_id, user_id, role, status)
    values (p_room, me, 'member', 'waitlist')
    on conflict (room_id, user_id) do update set status = 'waitlist', offer_until = null
      where public.room_members.status <> 'waitlist';
    return jsonb_build_object(
      'status', 'waitlist',
      'position', (select count(*) from public.room_members m where m.room_id = p_room and m.status = 'waitlist' and m.joined_at <= (select joined_at from public.room_members where room_id = p_room and user_id = me))
    );
  end if;

  v_price := case when r.billing = 'free' then 0 else r.price end;
  sub_id := gen_random_uuid();
  if v_price > 0 then
    if not public.setting_bool('wallet_enabled', true) then raise exception 'The wallet is not available right now'; end if;
    pin := case when p_pin is null then jsonb_build_object('ok', true) else public._pin_attempt(me, p_pin) end;
    if not coalesce((pin ->> 'ok')::boolean, false) then
      raise exception '%', case pin ->> 'reason'
        when 'no_pin' then 'Set your payment password first'
        when 'locked' then 'Payment password locked. Try again later'
        else 'Wrong payment password' end;
    end if;
    perform public.wallet_apply(me, -v_price, 'spend', 'room', 'room', r.id, 'room_join_' || sub_id, 'Room: ' || r.title);
    insert into public.room_subscriptions (id, room_id, user_id, price, status, current_period_end)
    values (sub_id, r.id, me, v_price, 'active', now() + interval '30 days');
    perform public._room_credit_tutor(r, sub_id, me, v_price, 'join', 'room_pay_' || sub_id);
  else
    insert into public.room_subscriptions (id, room_id, user_id, price, status, current_period_end, auto_renew)
    values (sub_id, r.id, me, 0, 'active', null, false)
    on conflict do nothing;
  end if;

  insert into public.room_members (room_id, user_id, role, status, offer_until)
  values (p_room, me, 'member', 'active', null)
  on conflict (room_id, user_id) do update set status = 'active', offer_until = null, role = 'member', joined_at = now();

  select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'A student') into my_name from public.profiles where id = me;
  perform public.notify_business_team(r.business_id, 'New member in ' || r.title, my_name || ' joined' || case when v_price > 0 then ' (₦' || v_price::text || ')' else '' end || '.', '/rooms/' || r.id);
  perform public.notify_user(me, 'You joined ' || r.title, 'Open the room to chat and see the next class.', '/rooms/' || r.id);
  return jsonb_build_object('status', 'joined', 'paid', v_price);
end;
$$;

create or replace function public.room_leave(p_room uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  update public.room_members set status = 'left'
   where room_id = p_room and user_id = auth.uid() and role = 'member' and status in ('active', 'waitlist');
  update public.room_subscriptions set status = 'cancelled', auto_renew = false, cancelled_at = now()
   where room_id = p_room and user_id = auth.uid() and status in ('active', 'past_due');
end;
$$;

create or replace function public.set_room_auto_renew(p_room uuid, p_on boolean)
returns void
language sql security definer
set search_path = public
as $$
  update public.room_subscriptions set auto_renew = p_on
   where room_id = p_room and user_id = auth.uid() and status in ('active', 'past_due') and price > 0;
$$;

create or replace function public._room_refund(p_payment uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  p public.room_payments;
  r public.rooms;
begin
  select * into p from public.room_payments where id = p_payment for update;
  if not found or p.status <> 'pending' then raise exception 'This payment can no longer be refunded'; end if;
  select * into r from public.rooms where id = p.room_id;
  perform public.wallet_apply(p.payer_id, p.amount, 'refund', 'room', 'room', p.room_id, 'room_refund_' || p.id, 'Refund: ' || r.title);
  update public.room_payments set status = 'refunded', refund_reason = p_reason where id = p.id;
  update public.room_subscriptions set status = 'refunded', auto_renew = false, cancelled_at = now() where id = p.subscription_id;
  update public.room_members set status = 'removed' where room_id = p.room_id and user_id = p.payer_id and role = 'member';
  perform public.notify_user(p.payer_id, 'Refund sent', '₦' || p.amount::text || ' for "' || r.title || '" is back in your wallet.', '/wallet');
  perform public.notify_business_team(r.business_id, 'Refund issued', '₦' || p.amount::text || ' was refunded for ' || r.title || '.', '/rooms/' || r.id);
end;
$$;
revoke execute on function public._room_refund(uuid, text) from public, anon, authenticated;

create or replace function public.room_refund(p_payment uuid, p_reason text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  p public.room_payments;
begin
  select * into p from public.room_payments where id = p_payment;
  if not found then raise exception 'Payment not found'; end if;
  if not (public.can_manage_business(p.business_id) or public.is_staff()) then raise exception 'Not allowed'; end if;
  perform public._room_refund(p_payment, coalesce(nullif(trim(p_reason), ''), 'Refunded by the tutor'));
end;
$$;

-- A student asks for their money back: allowed for a short time and only before they attended a class.
create or replace function public.room_request_refund(p_room uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  p public.room_payments;
begin
  select * into p from public.room_payments
   where room_id = p_room and payer_id = auth.uid() and status = 'pending'
   order by created_at desc limit 1;
  if not found then raise exception 'Nothing to refund. The payment may already be with the tutor.'; end if;
  if p.created_at < now() - make_interval(hours => public.setting_num('room_refund_hours', 24)::int) then
    raise exception 'The refund window has closed';
  end if;
  if exists (select 1 from public.room_session_attendance a where a.room_id = p_room and a.user_id = auth.uid()) then
    raise exception 'You already attended a class in this room';
  end if;
  perform public._room_refund(p.id, 'Student request');
end;
$$;

-- Daily: renew subscriptions from the student wallet, warn first, free the seat after the grace period.
create or replace function public.room_renew_due()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_subscriptions;
  r public.rooms;
  n integer := 0;
  grace integer := public.setting_num('room_grace_days', 3)::int;
begin
  -- Heads-up two days before.
  for s in
    select * from public.room_subscriptions
     where status = 'active' and price > 0 and auto_renew and current_period_end between now() and now() + interval '2 days' and reminded_at is null
  loop
    select * into r from public.rooms where id = s.room_id;
    perform public.notify_user(s.user_id, 'Room renews soon', '₦' || s.price::text || ' for "' || r.title || '" will be taken from your wallet on ' || to_char(s.current_period_end, 'DD Mon') || '. Keep enough balance.', '/rooms/' || r.id);
    update public.room_subscriptions set reminded_at = now() where id = s.id;
  end loop;

  for s in
    select * from public.room_subscriptions
     where status in ('active', 'past_due') and price > 0 and current_period_end <= now()
     for update skip locked
  loop
    select * into r from public.rooms where id = s.room_id;
    if not s.auto_renew or r.status = 'closed' then
      update public.room_subscriptions set status = 'expired' where id = s.id;
      update public.room_members set status = 'expired' where room_id = s.room_id and user_id = s.user_id and role = 'member';
      perform public.notify_user(s.user_id, 'Your room access ended', 'Rejoin "' || r.title || '" any time.', '/rooms/' || r.id);
      continue;
    end if;
    begin
      perform public.wallet_apply(s.user_id, -s.price, 'spend', 'room', 'room', r.id, 'room_renew_' || s.id || '_' || to_char(s.current_period_end, 'YYYYMMDD'), 'Room renewal: ' || r.title);
      update public.room_subscriptions
         set status = 'active', current_period_end = current_period_end + interval '30 days', reminded_at = null
       where id = s.id;
      perform public._room_credit_tutor(r, s.id, s.user_id, s.price, 'renew', 'room_pay_' || s.id || '_' || to_char(s.current_period_end, 'YYYYMMDD'));
      n := n + 1;
    exception when others then
      if s.current_period_end + make_interval(days => grace) <= now() then
        update public.room_subscriptions set status = 'expired', auto_renew = false where id = s.id;
        update public.room_members set status = 'expired' where room_id = s.room_id and user_id = s.user_id and role = 'member';
        perform public.notify_user(s.user_id, 'You left ' || r.title, 'Your wallet could not cover the renewal. Rejoin any time.', '/rooms/' || r.id);
      elsif s.status <> 'past_due' then
        update public.room_subscriptions set status = 'past_due' where id = s.id;
        perform public.notify_user(s.user_id, 'Renewal failed', 'Top up your wallet by ₦' || s.price::text || ' to stay in "' || r.title || '". You have ' || grace || ' days.', '/wallet');
      end if;
    end;
  end loop;
  return n;
end;
$$;

-- Frequent: move payments past the refund window into the tutor balance.
create or replace function public.room_release_payments()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  p public.room_payments;
  pct numeric := public.setting_num('room_share_pct', 0);
  fee numeric;
  n integer := 0;
begin
  for p in
    select * from public.room_payments where status = 'pending' and release_at <= now() for update skip locked
  loop
    fee := round(p.amount * pct / 100, 2);
    insert into public.business_entries (business_id, kind, amount, reference, note)
    values (p.business_id, 'sale', p.amount, 'room_rel_' || p.id, 'Room payment')
    on conflict (reference) do nothing;
    if fee > 0 then
      insert into public.business_entries (business_id, kind, amount, reference, note)
      values (p.business_id, 'commission', -fee, 'room_fee_' || p.id, 'CampusOS fee')
      on conflict (reference) do nothing;
    end if;
    update public.room_payments set status = 'released', released_at = now() where id = p.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Room money counts as pending until it is released.
create or replace function public.business_pending(p_business uuid)
returns numeric
language sql stable security definer
set search_path to 'public'
as $$
  select case when public.can_operate_business(p_business) then
    coalesce((
      select sum(f.total - coalesce(f.commission, 0))
        from public.food_orders f
       where f.business_id = p_business and f.payment_method = 'wallet' and f.payment_status = 'paid'
         and f.status in ('placed', 'accepted', 'preparing', 'ready')
    ), 0)
    + coalesce((
      select sum(m.amount - round(m.amount * m.commission_pct / 100, 2))
        from public.market_orders m
       where m.seller_business_id = p_business
         and m.status in ('awaiting_seller', 'accepted', 'seller_confirmed', 'disputed')
    ), 0)
    + coalesce((
      select sum(rp.amount - round(rp.amount * public.setting_num('room_share_pct', 0) / 100, 2))
        from public.room_payments rp
       where rp.business_id = p_business and rp.status = 'pending'
    ), 0)
  else 0 end;
$$;

-- ---------------------------------------------------------------------------
-- Classes: schedule, sessions, join, reminders
-- ---------------------------------------------------------------------------
create or replace function public.room_generate_sessions()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  sc public.room_schedule;
  d date;
  at_ts timestamptz;
  n integer := 0;
  c integer;
begin
  for sc in
    select s.* from public.room_schedule s join public.rooms r on r.id = s.room_id
     where s.active and r.status in ('published', 'paused')
  loop
    for d in select generate_series((now() at time zone 'Africa/Lagos')::date, (now() at time zone 'Africa/Lagos')::date + 14, '1 day')::date loop
      if (sc.weekday is not null and extract(dow from d) = sc.weekday) or (sc.on_date is not null and sc.on_date = d) then
        at_ts := (d + sc.start_time) at time zone 'Africa/Lagos';
        continue when at_ts < now() - interval '5 minutes';
        insert into public.room_sessions (room_id, schedule_id, title, mode, scheduled_at, ends_at)
        values (sc.room_id, sc.id, sc.title, sc.mode, at_ts, at_ts + make_interval(mins => sc.duration_min))
        on conflict (schedule_id, scheduled_at) where schedule_id is not null do nothing;
        get diagnostics c = row_count;
        n := n + c;
      end if;
    end loop;
  end loop;
  return n;
end;
$$;

create or replace function public.schedule_room_session(p_room uuid, p_title text, p_at timestamptz, p_minutes integer default 60, p_mode text default 'video')
returns public.room_sessions
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_sessions;
begin
  if not public.can_manage_room(p_room) then raise exception 'Not allowed'; end if;
  if p_at < now() - interval '10 minutes' then raise exception 'Pick a time in the future'; end if;
  insert into public.room_sessions (room_id, title, mode, scheduled_at, ends_at)
  values (p_room, coalesce(nullif(trim(p_title), ''), 'Class'), coalesce(nullif(p_mode, ''), 'video'), p_at, p_at + make_interval(mins => greatest(10, least(coalesce(p_minutes, 60), 360))))
  returning * into s;
  perform public._room_notify_members(p_room, 'Class scheduled', s.title || ' · ' || to_char(p_at at time zone 'Africa/Lagos', 'Dy DD Mon, HH24:MI'), '/rooms/' || p_room, true);
  return s;
end;
$$;

create or replace function public._room_notify_members(p_room uuid, p_title text, p_body text, p_link text, p_skip_owner boolean default false)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.notifications (user_id, title, body, link, category, group_key)
  select m.user_id, p_title, p_body, p_link, 'rooms', 'room_' || p_room
    from public.room_members m
   where m.room_id = p_room and m.status = 'active' and not (p_skip_owner and m.role = 'owner');
end;
$$;
revoke execute on function public._room_notify_members(uuid, text, text, text, boolean) from public, anon, authenticated;

create or replace function public.start_room_session(p_session uuid)
returns public.room_sessions
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_sessions;
  r public.rooms;
begin
  select * into s from public.room_sessions where id = p_session for update;
  if not found then raise exception 'Class not found'; end if;
  if not public.can_manage_room(s.room_id) then raise exception 'Not allowed'; end if;
  select * into r from public.rooms where id = s.room_id;
  if r.status <> 'published' then raise exception 'Open the room first'; end if;
  if s.status = 'ended' or s.status = 'cancelled' then raise exception 'This class is over'; end if;
  update public.room_sessions
     set status = 'live', started_at = coalesce(started_at, now()), started_by = coalesce(started_by, auth.uid()),
         join_url = coalesce(join_url, 'https://meet.jit.si/campusos-room-' || room_name),
         ends_at = greatest(ends_at, now() + interval '30 minutes')
   where id = p_session returning * into s;
  perform public._room_notify_members(s.room_id, r.title || ' is live', s.title || ' has started. Tap to join.', '/rooms/' || s.room_id, true);
  return s;
end;
$$;

create or replace function public.end_room_session(p_session uuid)
returns public.room_sessions
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_sessions;
begin
  select * into s from public.room_sessions where id = p_session for update;
  if not found or not public.can_manage_room(s.room_id) then raise exception 'Not allowed'; end if;
  update public.room_sessions set status = 'ended', ended_at = now() where id = p_session returning * into s;
  return s;
end;
$$;

create or replace function public.cancel_room_session(p_session uuid, p_reason text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_sessions;
begin
  select * into s from public.room_sessions where id = p_session for update;
  if not found or not public.can_manage_room(s.room_id) then raise exception 'Not allowed'; end if;
  update public.room_sessions set status = 'cancelled', notes = coalesce(nullif(trim(p_reason), ''), notes) where id = p_session;
  perform public._room_notify_members(s.room_id, 'Class cancelled', s.title || ' on ' || to_char(s.scheduled_at at time zone 'Africa/Lagos', 'Dy DD Mon, HH24:MI') || ' was cancelled.', '/rooms/' || s.room_id, true);
end;
$$;

create or replace function public.join_room_session(p_session uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_sessions;
begin
  select * into s from public.room_sessions where id = p_session;
  if not found then raise exception 'Class not found'; end if;
  if not (public.is_room_member(s.room_id) or public.can_manage_room(s.room_id)) then raise exception 'Join the room first'; end if;
  if s.status <> 'live' then raise exception 'This class has not started yet'; end if;
  insert into public.room_session_attendance (session_id, user_id, room_id) values (p_session, auth.uid(), s.room_id)
    on conflict do nothing;
  update public.room_members set last_attended_at = now() where room_id = s.room_id and user_id = auth.uid();
  return jsonb_build_object('join_url', s.join_url, 'mode', s.mode, 'room_name', s.room_name, 'title', s.title);
end;
$$;

create or replace function public.room_session_reminders()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_sessions;
  r public.rooms;
  n integer := 0;
begin
  perform public.room_generate_sessions();
  for s in
    select * from public.room_sessions
     where status = 'scheduled' and not reminder_sent and scheduled_at between now() and now() + interval '15 minutes'
     for update skip locked
  loop
    select * into r from public.rooms where id = s.room_id;
    if r.status = 'published' then
      perform public._room_notify_members(s.room_id, s.title || ' starts soon', r.title || ' · ' || to_char(s.scheduled_at at time zone 'Africa/Lagos', 'HH24:MI'), '/rooms/' || s.room_id);
      n := n + 1;
    end if;
    update public.room_sessions set reminder_sent = true where id = s.id;
  end loop;
  -- Close classes nobody ended.
  update public.room_sessions set status = 'ended', ended_at = now() where status = 'live' and ends_at < now() - interval '2 hours';
  update public.room_sessions set status = 'cancelled' where status = 'scheduled' and ends_at < now();
  return n;
end;
$$;

-- Classes of the rooms I am in (for the timetable).
create or replace function public.my_room_sessions(p_from timestamptz default now() - interval '1 day', p_to timestamptz default now() + interval '14 days')
returns table (id uuid, room_id uuid, room_title text, title text, mode text, scheduled_at timestamptz, ends_at timestamptz, status text)
language sql stable security definer
set search_path = public
as $$
  select s.id, s.room_id, r.title, s.title, s.mode, s.scheduled_at, s.ends_at, s.status
    from public.room_sessions s
    join public.rooms r on r.id = s.room_id
    join public.room_members m on m.room_id = s.room_id and m.user_id = auth.uid() and m.status = 'active'
   where s.scheduled_at between p_from and p_to and s.status in ('scheduled', 'live')
   order by s.scheduled_at;
$$;

-- Plan lapsed -> rooms pause; plan paid again -> they open.
create or replace function public.rooms_sync_plan()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  r public.rooms;
  n integer := 0;
begin
  for r in select * from public.rooms where status = 'published' and not public.tutor_plan_ok(business_id) loop
    update public.rooms set status = 'paused', paused_reason = 'plan' where id = r.id;
    perform public.notify_business_team(r.business_id, 'Your rooms are paused', 'Pay your CampusOS plan to open "' || r.title || '" again.', '/plan');
    perform public._room_notify_members(r.id, r.title || ' is paused', 'The tutor is sorting out their plan. Your access is safe.', '/rooms/' || r.id, true);
    n := n + 1;
  end loop;
  for r in select * from public.rooms where status = 'paused' and paused_reason = 'plan' and public.tutor_plan_ok(business_id) loop
    update public.rooms set status = 'published', paused_reason = null where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Members: roles, removal, list
-- ---------------------------------------------------------------------------
create or replace function public.set_room_member_role(p_room uuid, p_user uuid, p_role text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not (public.is_staff() or exists (select 1 from public.rooms r where r.id = p_room and public.can_manage_business(r.business_id))) then
    raise exception 'Only the tutor can change roles';
  end if;
  if p_role not in ('admin', 'member') then raise exception 'Invalid role'; end if;
  update public.room_members set role = p_role where room_id = p_room and user_id = p_user and role <> 'owner';
end;
$$;

create or replace function public.remove_room_member(p_room uuid, p_user uuid, p_ban boolean default false)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.can_manage_room(p_room) then raise exception 'Not allowed'; end if;
  update public.room_members set status = case when p_ban then 'banned' else 'removed' end
   where room_id = p_room and user_id = p_user and role = 'member';
  update public.room_subscriptions set status = 'cancelled', auto_renew = false, cancelled_at = now()
   where room_id = p_room and user_id = p_user and status in ('active', 'past_due');
end;
$$;

create or replace function public.room_member_list(p_room uuid)
returns table (user_id uuid, name text, avatar_url text, role text, status text, joined_at timestamptz, last_attended_at timestamptz, classes_attended bigint, paid_until timestamptz, price numeric)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.is_room_member(p_room) or public.can_manage_room(p_room)) then raise exception 'Not allowed'; end if;
  return query
  select m.user_id,
         case when sp.kind = 'exam_prep' and not public.can_manage_room(p_room) then coalesce(nullif(trim(p.first_name), ''), 'Student')
              else coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.full_name), ''), 'Student') end,
         case when sp.kind = 'exam_prep' and not public.can_manage_room(p_room) then null else p.avatar_url end,
         m.role, m.status, m.joined_at, m.last_attended_at,
         (select count(*) from public.room_session_attendance a where a.room_id = m.room_id and a.user_id = m.user_id),
         sub.current_period_end, sub.price
    from public.room_members m
    left join public.profiles p on p.id = m.user_id
    left join public.student_profiles sp on sp.user_id = m.user_id
    left join lateral (select s.current_period_end, s.price from public.room_subscriptions s where s.room_id = m.room_id and s.user_id = m.user_id and s.status in ('active', 'past_due') order by s.created_at desc limit 1) sub on true
   where m.room_id = p_room
     and (m.status = 'active' or (public.can_manage_room(p_room) and m.status in ('waitlist', 'expired')))
   order by (m.role = 'owner') desc, (m.role = 'admin') desc, m.joined_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- Files
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('room-files', 'room-files', false, 52428800)
on conflict (id) do nothing;

create or replace function public.room_can_upload(p_room uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.can_manage_room(p_room)
      or exists (
        select 1 from public.rooms r join public.room_members m on m.room_id = r.id and m.user_id = auth.uid() and m.status = 'active'
         where r.id = p_room and r.files_policy = 'all'
      );
$$;

drop policy if exists "room files read" on storage.objects;
create policy "room files read" on storage.objects for select to authenticated
  using (bucket_id = 'room-files'
    and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then (public.is_room_member(((storage.foldername(name))[1])::uuid) or public.can_manage_room(((storage.foldername(name))[1])::uuid))
             else false end);
drop policy if exists "room files upload" on storage.objects;
create policy "room files upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'room-files'
    and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then public.room_can_upload(((storage.foldername(name))[1])::uuid)
             else false end);
drop policy if exists "room files delete" on storage.objects;
create policy "room files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'room-files'
    and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then public.can_manage_room(((storage.foldername(name))[1])::uuid)
             else false end);

create or replace function public.add_room_file(p_room uuid, p_name text, p_path text, p_mime text, p_size bigint)
returns public.room_files
language plpgsql security definer
set search_path = public
as $$
declare
  f public.room_files;
begin
  if not public.room_can_upload(p_room) then raise exception 'Only the tutor can add files here'; end if;
  if p_path not like p_room::text || '/%' then raise exception 'Bad file path'; end if;
  if coalesce(p_size, 0) > 52428800 then raise exception 'Files can be up to 50 MB'; end if;
  insert into public.room_files (room_id, uploader_id, name, path, mime, size_bytes)
  values (p_room, auth.uid(), left(trim(p_name), 160), p_path, p_mime, coalesce(p_size, 0)) returning * into f;
  perform public._room_notify_members(p_room, 'New file', left(trim(p_name), 120), '/rooms/' || p_room, true);
  return f;
end;
$$;

create or replace function public.delete_room_file(p_file uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  f public.room_files;
begin
  select * into f from public.room_files where id = p_file;
  if not found then return; end if;
  if not (public.can_manage_room(f.room_id) or f.uploader_id = auth.uid()) then raise exception 'Not allowed'; end if;
  delete from public.room_files where id = p_file;
end;
$$;

-- ---------------------------------------------------------------------------
-- Discover
-- ---------------------------------------------------------------------------
create or replace function public.discover_rooms(
  p_search text default null,
  p_category text default null,
  p_price text default null,
  p_section text default 'all',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  id uuid, slug text, title text, summary text, cover_url text, category text, subject text, price numeric, billing text,
  member_count integer, capacity integer, rating_avg numeric, rating_count integer, tutor_name text, tutor_logo text,
  verification_level text, featured boolean, audience_type text, joined boolean, full boolean, next_session timestamptz, created_at timestamptz
)
language plpgsql stable security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  q text := nullif(trim(coalesce(p_search, '')), '');
begin
  if me is null then raise exception 'Sign in first'; end if;
  return query
  select r.id, r.slug, r.title, r.summary, r.cover_url, r.category, r.subject, r.price, r.billing,
         r.member_count, r.capacity, r.rating_avg, r.rating_count, b.display_name, b.logo_url, b.verification_level,
         (r.featured_until is not null and r.featured_until > now()), r.audience_type,
         public.is_room_member(r.id, me), (r.capacity is not null and r.member_count >= r.capacity),
         (select min(s.scheduled_at) from public.room_sessions s where s.room_id = r.id and s.status in ('scheduled', 'live') and s.scheduled_at > now() - interval '1 hour'),
         r.created_at
    from public.rooms r
    join public.business_profiles b on b.id = r.business_id
   where r.status = 'published'
     and (public.is_staff() or public.room_audience_problem(r, me) is null)
     and (q is null or r.title ilike '%' || q || '%' or r.summary ilike '%' || q || '%' or coalesce(r.subject, '') ilike '%' || q || '%' or b.display_name ilike '%' || q || '%' or exists (select 1 from unnest(r.topics) t where t ilike '%' || q || '%'))
     and (p_category is null or p_category = 'all' or r.category = p_category)
     and (p_price is null or p_price = 'any' or (p_price = 'free' and r.billing = 'free') or (p_price = 'paid' and r.billing = 'monthly'))
     and (p_section = 'all'
          or (p_section = 'featured' and r.featured_until > now())
          or (p_section = 'free' and r.billing = 'free')
          or (p_section = 'new' and r.published_at > now() - interval '14 days')
          or (p_section = 'popular' and r.member_count > 0)
          or (p_section = 'mine' and public.is_room_member(r.id, me))
          or (p_section = 'for_you' and not public.is_room_member(r.id, me)))
   order by
     case when p_section = 'popular' then r.member_count end desc nulls last,
     case when p_section in ('all', 'featured') then (r.featured_until is not null and r.featured_until > now()) end desc nulls last,
     case when p_section = 'for_you' then (r.subject is not null and exists (
        select 1 from public.student_profiles sp
         where sp.user_id = me and (r.subject = any (coalesce(sp.exam_subjects, '{}')) or lower(coalesce(sp.department_name, '')) like '%' || lower(r.subject) || '%'))) end desc nulls last,
     r.rating_avg desc, r.published_at desc nulls last
   limit least(coalesce(p_limit, 20), 50) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Share cards for the website (no sign-in): only public, school-free rooms.
create or replace function public.public_room(p_key text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', r.id, 'slug', r.slug, 'title', r.title, 'summary', r.summary, 'cover_url', r.cover_url, 'category', r.category,
    'subject', r.subject, 'price', r.price, 'billing', r.billing, 'member_count', r.member_count, 'rating_avg', r.rating_avg,
    'rating_count', r.rating_count, 'tutor', b.display_name, 'tutor_logo', b.logo_url, 'invite_code', r.invite_code,
    'audience_type', r.audience_type
  )
  from public.rooms r join public.business_profiles b on b.id = r.business_id
  where r.status = 'published' and (r.slug = p_key or r.invite_code = upper(p_key))
  limit 1;
$$;

create or replace function public.feature_room(p_room uuid, p_days integer)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_staff() then raise exception 'Only CampusOS staff can feature rooms'; end if;
  update public.rooms set featured_until = case when coalesce(p_days, 0) > 0 then now() + make_interval(days => p_days) else null end where id = p_room;
end;
$$;

create or replace function public.room_by_invite(p_code text)
returns uuid
language sql stable security definer
set search_path = public
as $$
  select id from public.rooms where invite_code = upper(trim(p_code)) and status in ('published', 'paused') limit 1;
$$;

-- Tutor dashboard numbers
create or replace function public.tutor_dashboard(p_business uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.can_manage_business(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'rooms', (select count(*) from public.rooms where business_id = p_business and status in ('published', 'paused', 'draft')),
    'published', (select count(*) from public.rooms where business_id = p_business and status = 'published'),
    'members', (select coalesce(sum(member_count), 0) from public.rooms where business_id = p_business),
    'pending', (select coalesce(sum(amount), 0) from public.room_payments where business_id = p_business and status = 'pending'),
    'released', (select coalesce(sum(amount), 0) from public.room_payments where business_id = p_business and status = 'released'),
    'refunded', (select coalesce(sum(amount), 0) from public.room_payments where business_id = p_business and status = 'refunded'),
    'next_class', (select min(s.scheduled_at) from public.room_sessions s join public.rooms r on r.id = s.room_id where r.business_id = p_business and s.status = 'scheduled' and s.scheduled_at > now()),
    'plan', public.business_plan_state(p_business)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Categories for notification links + permissions + schedules
-- ---------------------------------------------------------------------------
create or replace function public.notification_category_for(p_link text, p_title text)
returns text
language sql immutable
set search_path = public
as $$
  select case
    when p_link is null then 'general'
    when p_link ~ '^/(billing|wallet|payment-security|orders|market-orders|listings/orders|listings/market-orders)' then 'money'
    when p_link ~ '^/(study/(class|classes|exams|assignments|planner|timetable)|school|roles)' then 'school'
    when p_link ~ '^/(study/groups|rooms|community)' then 'rooms'
    when p_link ~ '^/(post|feed|people|profile/)' then 'mentions'
    when p_title like 'Campus announcement:%' then 'school'
    else 'general'
  end
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'is_room_member(uuid, uuid)', 'can_manage_room(uuid)', 'tutor_plan_ok(uuid)', 'save_room(uuid, uuid, jsonb)', 'set_room_status(uuid, text)',
    'save_room_schedule(uuid, jsonb)', 'room_join(uuid, text)', 'room_leave(uuid)', 'set_room_auto_renew(uuid, boolean)',
    'room_refund(uuid, text)', 'room_request_refund(uuid)', 'schedule_room_session(uuid, text, timestamptz, integer, text)',
    'start_room_session(uuid)', 'end_room_session(uuid)', 'cancel_room_session(uuid, text)', 'join_room_session(uuid)',
    'my_room_sessions(timestamptz, timestamptz)', 'set_room_member_role(uuid, uuid, text)', 'remove_room_member(uuid, uuid, boolean)',
    'room_member_list(uuid)', 'room_can_upload(uuid)', 'add_room_file(uuid, text, text, text, bigint)', 'delete_room_file(uuid)',
    'discover_rooms(text, text, text, text, integer, integer)', 'feature_room(uuid, integer)', 'room_by_invite(text)', 'tutor_dashboard(uuid)',
    'business_pending(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
  -- Public share card
  revoke all on function public.public_room(text) from public;
  grant execute on function public.public_room(text) to anon, authenticated;
  -- Jobs and internals: server side only
  foreach fn in array array['room_renew_due()', 'room_release_payments()', 'room_generate_sessions()', 'room_session_reminders()', 'rooms_sync_plan()', 'room_audience_problem(public.rooms, uuid)', '_slugify(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Schedules
-- ---------------------------------------------------------------------------
select cron.schedule('campusos-room-renew', '15 5 * * *', $$select public.room_renew_due()$$);
select cron.schedule('campusos-room-release', '*/10 * * * *', $$select public.room_release_payments()$$);
select cron.schedule('campusos-room-reminders', '*/5 * * * *', $$select public.room_session_reminders()$$);
select cron.schedule('campusos-room-plan-sync', '40 * * * *', $$select public.rooms_sync_plan()$$);
