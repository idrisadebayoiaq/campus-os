-- Emergency contacts + SOS.
-- A student adds up to 5 trusted people. App users must accept first (nobody can be spammed).
-- Tapping SOS notifies every accepted contact with a high-priority push and shares live location.
-- Contacts can only read ACTIVE alerts addressed to them.

-- 1. Optional global switch for SOS alerts (default on). -----------------------------

alter table public.notification_preferences
  add column if not exists sos_alerts boolean not null default true;

-- Link /sos/... follows the sos_alerts switch only. It ignores the study lock, chat and quiet switches.
create or replace function public.alert_switch_for(p_link text, p_title text)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select case
    when p_link like '/sos/%' or p_link = '/sos' then 'sos_alerts'
    when p_title like 'Assignment graded%' then null
    when p_title in (
      'New room that fits you',
      'Price dropped on a room you saved',
      'A room you saved is available'
    ) then 'housing_alerts'
    when p_link like '/study/feed%' then 'study_tips'
    when p_link like '/study/groups%' then 'study_group_messages'
    when p_link like '/study/exams%' then 'examination_alerts'
    when p_link like '/study/assignments%' or p_link like '/study/planner%' then 'academic_reminders'
    when p_link like '/study/timetable%' or p_link like '/study/classes%' or p_link like '/study/class/%' then 'lecture_alerts'
    when p_link = '/notifications' and p_title like 'Campus announcement:%' then 'campus_announcements'
    else null
  end;
$$;
revoke execute on function public.alert_switch_for(text, text) from public, anon, authenticated;

-- 2. Tables --------------------------------------------------------------------------

create table if not exists public.emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  contact_user_id uuid references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  phone text check (phone is null or char_length(phone) between 7 and 20),
  relationship text check (relationship is null or char_length(relationship) <= 40),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  requested_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  removed_at timestamptz,
  check (contact_user_id is not null or phone is not null),
  check (contact_user_id is distinct from user_id)
);
create unique index if not exists emergency_contacts_pair_idx
  on public.emergency_contacts (user_id, contact_user_id) where contact_user_id is not null;
create index if not exists emergency_contacts_user_idx on public.emergency_contacts (user_id) where removed_at is null;
create index if not exists emergency_contacts_contact_idx on public.emergency_contacts (contact_user_id) where contact_user_id is not null;

create table if not exists public.sos_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'resolved', 'false_alarm')),
  lat double precision check (lat is null or lat between -90 and 90),
  lng double precision check (lng is null or lng between -180 and 180),
  accuracy double precision,
  address text check (address is null or char_length(address) <= 240),
  battery integer check (battery is null or battery between 0 and 100),
  message text check (message is null or char_length(message) <= 240),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists sos_alerts_user_idx on public.sos_alerts (user_id, created_at desc);
create index if not exists sos_alerts_active_idx on public.sos_alerts (user_id) where status = 'active';

create table if not exists public.sos_alert_recipients (
  alert_id uuid not null references public.sos_alerts (id) on delete cascade,
  contact_user_id uuid not null references public.profiles (id) on delete cascade,
  notified_at timestamptz not null default now(),
  seen_at timestamptz,
  primary key (alert_id, contact_user_id)
);
create index if not exists sos_alert_recipients_contact_idx on public.sos_alert_recipients (contact_user_id, notified_at desc);

alter table public.emergency_contacts enable row level security;
alter table public.sos_alerts enable row level security;
alter table public.sos_alert_recipients enable row level security;

revoke all on public.emergency_contacts, public.sos_alerts, public.sos_alert_recipients from public, anon;
grant select on public.emergency_contacts, public.sos_alerts, public.sos_alert_recipients to authenticated;

drop policy if exists "contacts read own or addressed" on public.emergency_contacts;
create policy "contacts read own or addressed" on public.emergency_contacts
  for select to authenticated
  using (user_id = (select auth.uid()) or contact_user_id = (select auth.uid()));

drop policy if exists "sos owner reads" on public.sos_alerts;
create policy "sos owner reads" on public.sos_alerts
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "sos contact reads active" on public.sos_alerts;
create policy "sos contact reads active" on public.sos_alerts
  for select to authenticated
  using (
    status = 'active'
    and updated_at > now() - interval '12 hours'
    and exists (
      select 1
        from public.sos_alert_recipients r
        join public.emergency_contacts c
          on c.user_id = sos_alerts.user_id and c.contact_user_id = r.contact_user_id
       where r.alert_id = sos_alerts.id
         and r.contact_user_id = (select auth.uid())
         and c.status = 'accepted' and c.removed_at is null
    )
  );

drop policy if exists "sos recipients read own" on public.sos_alert_recipients;
create policy "sos recipients read own" on public.sos_alert_recipients
  for select to authenticated
  using (contact_user_id = (select auth.uid()));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sos_alerts'
  ) then
    alter publication supabase_realtime add table public.sos_alerts;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'emergency_contacts'
  ) then
    alter publication supabase_realtime add table public.emergency_contacts;
  end if;
end $$;

-- 3. Contacts -------------------------------------------------------------------------

create or replace function public.add_emergency_contact(
  p_user uuid, p_name text, p_phone text, p_relation text
) returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_phone text;
  v_name text;
  v_rel text := nullif(left(trim(coalesce(p_relation, '')), 40), '');
  ex public.emergency_contacts;
  cnt integer;
  v_id uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtext('emergency_contacts:' || me::text));

  v_phone := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
  if v_phone is not null and char_length(v_phone) not between 7 and 16 then
    raise exception 'Check the phone number';
  end if;
  if p_user is null and v_phone is null then
    raise exception 'Pick a person or add a phone number';
  end if;
  if p_user = me then raise exception 'Pick someone else'; end if;

  if p_user is not null then
    if not exists (select 1 from public.profiles where id = p_user)
       or public.is_blocked_between(me, p_user) then
      raise exception 'This person is not available';
    end if;
    v_name := coalesce(nullif(left(trim(coalesce(p_name, '')), 80), ''), public._person_name(p_user));
  else
    v_name := nullif(left(trim(coalesce(p_name, '')), 80), '');
    if v_name is null then raise exception 'Add a name'; end if;
  end if;

  select count(*) into cnt
    from public.emergency_contacts
   where user_id = me and removed_at is null and status <> 'declined';

  if p_user is not null then
    select * into ex from public.emergency_contacts where user_id = me and contact_user_id = p_user for update;
    if found then
      if ex.removed_at is null and ex.status in ('pending', 'accepted') then
        raise exception 'Already added';
      end if;
      if ex.removed_at is null and ex.status = 'declined' and ex.responded_at > now() - interval '7 days' then
        raise exception 'This person said no. Try again later';
      end if;
      if ex.removed_at is not null and ex.requested_at > now() - interval '24 hours' then
        raise exception 'Try again later';
      end if;
      if cnt >= 5 then raise exception 'You can add up to 5 people'; end if;
      update public.emergency_contacts
         set status = 'pending', removed_at = null, requested_at = now(), responded_at = null,
             name = v_name, phone = v_phone, relationship = v_rel
       where id = ex.id;
      v_id := ex.id;
    end if;
  end if;

  if v_id is null then
    if cnt >= 5 then raise exception 'You can add up to 5 people'; end if;
    insert into public.emergency_contacts (user_id, contact_user_id, name, phone, relationship, status, responded_at)
    values (me, p_user, v_name, v_phone, v_rel,
            case when p_user is null then 'accepted' else 'pending' end,
            case when p_user is null then now() end)
    returning id into v_id;
  end if;

  if p_user is not null then
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, data)
    values (p_user,
            public._person_name(me) || ' added you as an emergency contact',
            'Tap to accept or decline.',
            '/sos/contacts', 'sos', me, 'sos-request-' || v_id,
            jsonb_build_object('kind', 'sos_request', 'contact_id', v_id));
  end if;
  return v_id;
end;
$$;

create or replace function public.respond_emergency_contact(p_id uuid, p_accept boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c public.emergency_contacts;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into c from public.emergency_contacts
   where id = p_id and contact_user_id = me and removed_at is null for update;
  if not found or c.status = 'declined' then raise exception 'Request not found'; end if;
  if p_accept and c.status = 'accepted' then return; end if;
  if not p_accept and c.status = 'declined' then return; end if;

  update public.emergency_contacts
     set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where id = c.id;

  if p_accept then
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, data)
    values (c.user_id, public._person_name(me) || ' is now your emergency contact',
            'They will get your SOS alerts.', '/sos/contacts', 'sos', me, 'sos-accept-' || c.id,
            jsonb_build_object('kind', 'sos_accepted'));
  elsif c.status = 'accepted' then
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, data)
    values (c.user_id, public._person_name(me) || ' left your emergency contacts',
            'Add someone else so you stay covered.', '/sos/contacts', 'sos', me, 'sos-left-' || c.id,
            jsonb_build_object('kind', 'sos_left'));
  end if;
end;
$$;

create or replace function public.remove_emergency_contact(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c public.emergency_contacts;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into c from public.emergency_contacts where id = p_id and user_id = me for update;
  if not found then raise exception 'Contact not found'; end if;
  if c.contact_user_id is null then
    delete from public.emergency_contacts where id = c.id;
  else
    -- Kept (hidden) so the same person cannot be asked again and again.
    update public.emergency_contacts set removed_at = now() where id = c.id;
  end if;
end;
$$;

create or replace function public.set_sos_alerts(p_on boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into public.notification_preferences (user_id, sos_alerts)
  values (auth.uid(), coalesce(p_on, true))
  on conflict (user_id) do update set sos_alerts = excluded.sos_alerts, updated_at = now();
end;
$$;

-- Everything the SOS screens need about my contacts, requests and active alert.
create or replace function public.my_emergency_contacts()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first'; end if;
  return jsonb_build_object(
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'contact_user_id', c.contact_user_id,
               'name', coalesce(case when c.contact_user_id is not null then public._person_name(c.contact_user_id) end, c.name),
               'avatar_url', p.avatar_url, 'phone', coalesce(c.phone, p.phone),
               'relationship', c.relationship, 'status', c.status,
               'app_user', c.contact_user_id is not null) order by c.created_at)
        from public.emergency_contacts c
        left join public.profiles p on p.id = c.contact_user_id
       where c.user_id = me and c.removed_at is null), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'owner_id', c.user_id, 'name', public._person_name(c.user_id),
               'avatar_url', p.avatar_url, 'relationship', c.relationship) order by c.requested_at desc)
        from public.emergency_contacts c
        join public.profiles p on p.id = c.user_id
       where c.contact_user_id = me and c.removed_at is null and c.status = 'pending'), '[]'::jsonb),
    'protecting', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'owner_id', c.user_id, 'name', public._person_name(c.user_id),
               'avatar_url', p.avatar_url, 'relationship', c.relationship) order by c.responded_at desc)
        from public.emergency_contacts c
        join public.profiles p on p.id = c.user_id
       where c.contact_user_id = me and c.removed_at is null and c.status = 'accepted'), '[]'::jsonb),
    'alerts_on', public.wants_alert(me, 'sos_alerts'),
    'active_alert', (
      select jsonb_build_object('id', a.id, 'created_at', a.created_at, 'updated_at', a.updated_at, 'message', a.message)
        from public.sos_alerts a
       where a.user_id = me and a.status = 'active' and a.updated_at > now() - interval '12 hours'
       order by a.created_at desc limit 1)
  );
end;
$$;

-- 4. SOS ------------------------------------------------------------------------------

create or replace function public.start_sos(
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy double precision default null,
  p_message text default null,
  p_address text default null,
  p_battery integer default null
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  a public.sos_alerts;
  nm text;
  msg text := nullif(left(trim(coalesce(p_message, '')), 240), '');
  addr text := nullif(left(trim(coalesce(p_address, '')), 240), '');
  n integer := 0;
  phones integer;
  r record;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if (p_lat is null) <> (p_lng is null) then raise exception 'Location is incomplete'; end if;
  if p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'Location is not valid';
  end if;
  perform pg_advisory_xact_lock(hashtext('sos:' || me::text));

  select count(*) into phones from public.emergency_contacts
   where user_id = me and removed_at is null and status = 'accepted' and phone is not null;

  select * into a from public.sos_alerts where user_id = me and status = 'active' order by created_at desc limit 1 for update;
  if found then
    if a.updated_at > now() - interval '30 minutes' then
      if p_lat is not null then
        update public.sos_alerts
           set lat = p_lat, lng = p_lng, accuracy = p_accuracy, address = coalesce(addr, address),
               battery = coalesce(p_battery, battery), updated_at = now()
         where id = a.id;
      end if;
      select count(*) into n from public.sos_alert_recipients where alert_id = a.id;
      return jsonb_build_object('id', a.id, 'notified', n, 'phone_contacts', phones, 'existing', true);
    end if;
    update public.sos_alerts set status = 'resolved', resolved_at = now() where id = a.id;
  end if;

  if (select count(*) from public.sos_alerts where user_id = me and created_at > now() - interval '10 minutes') >= 3 then
    raise exception 'Too many alerts. Call your contacts directly';
  end if;

  insert into public.sos_alerts (user_id, lat, lng, accuracy, address, battery, message)
  values (me, p_lat, p_lng, p_accuracy, addr, p_battery, msg)
  returning * into a;

  nm := public._person_name(me);
  for r in
    select c.contact_user_id
      from public.emergency_contacts c
     where c.user_id = me and c.removed_at is null and c.status = 'accepted'
       and c.contact_user_id is not null
       and not public.is_blocked_between(me, c.contact_user_id)
  loop
    insert into public.sos_alert_recipients (alert_id, contact_user_id) values (a.id, r.contact_user_id)
    on conflict do nothing;
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, priority, data)
    values (r.contact_user_id,
            'SOS from ' || nm,
            coalesce(msg, case when addr is not null then 'Needs help near ' || addr
                               when p_lat is not null then 'Needs help now. Tap to see where.'
                               else 'Needs help now. Location not available.' end),
            '/sos/' || a.id, 'sos', me, 'sos-' || a.id, 'alert',
            jsonb_build_object('kind', 'sos_start', 'alert_id', a.id));
    n := n + 1;
  end loop;

  return jsonb_build_object('id', a.id, 'notified', n, 'phone_contacts', phones, 'existing', false);
end;
$$;

create or replace function public.update_sos_location(
  p_alert uuid,
  p_lat double precision,
  p_lng double precision,
  p_accuracy double precision default null,
  p_battery integer default null
) returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Location is not valid';
  end if;
  update public.sos_alerts
     set lat = p_lat, lng = p_lng, accuracy = p_accuracy,
         battery = coalesce(p_battery, battery), updated_at = now()
   where id = p_alert and user_id = me and status = 'active';
  if not found then raise exception 'This alert is over'; end if;
end;
$$;

create or replace function public.resolve_sos(p_alert uuid, p_false_alarm boolean default false)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  a public.sos_alerts;
  nm text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into a from public.sos_alerts where id = p_alert and user_id = me for update;
  if not found then raise exception 'Alert not found'; end if;
  if a.status <> 'active' then return; end if;

  update public.sos_alerts
     set status = case when coalesce(p_false_alarm, false) then 'false_alarm' else 'resolved' end,
         resolved_at = now(), updated_at = now()
   where id = a.id;

  nm := public._person_name(me);
  update public.notifications set is_read = true
   where data ->> 'alert_id' = a.id::text and data ->> 'kind' = 'sos_start';

  insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, data)
  select r.contact_user_id,
         nm || ' is safe',
         case when coalesce(p_false_alarm, false) then 'False alarm. They are okay.' else 'They marked themselves safe.' end,
         '/sos/' || a.id, 'sos', me, 'sos-' || a.id,
         jsonb_build_object('kind', 'sos_safe', 'alert_id', a.id)
    from public.sos_alert_recipients r
   where r.alert_id = a.id;
end;
$$;

-- What a contact sees. Location only while the alert is active and they are still an accepted contact.
create or replace function public.sos_for_contact(p_alert uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  a public.sos_alerts;
  pr public.profiles;
  live boolean;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select al.* into a
    from public.sos_alerts al
    join public.sos_alert_recipients r on r.alert_id = al.id and r.contact_user_id = me
   where al.id = p_alert;
  if not found then raise exception 'Alert not found'; end if;

  update public.sos_alert_recipients set seen_at = now()
   where alert_id = a.id and contact_user_id = me and seen_at is null;

  live := a.status = 'active'
    and a.updated_at > now() - interval '12 hours'
    and exists (select 1 from public.emergency_contacts c
                 where c.user_id = a.user_id and c.contact_user_id = me
                   and c.status = 'accepted' and c.removed_at is null);
  select * into pr from public.profiles where id = a.user_id;

  return jsonb_build_object(
    'id', a.id, 'user_id', a.user_id,
    'name', public._person_name(a.user_id), 'avatar_url', pr.avatar_url,
    'phone', case when live then pr.phone end,
    'status', a.status, 'live', live,
    'lat', case when live then a.lat end, 'lng', case when live then a.lng end,
    'accuracy', case when live then a.accuracy end,
    'address', case when live then a.address end,
    'battery', case when live then a.battery end,
    'message', a.message,
    'created_at', a.created_at, 'updated_at', a.updated_at, 'resolved_at', a.resolved_at);
end;
$$;

create or replace function public.my_sos_inbox()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'user_id', a.user_id, 'name', public._person_name(a.user_id),
             'avatar_url', p.avatar_url, 'message', a.message,
             'created_at', a.created_at, 'updated_at', a.updated_at) order by a.created_at desc)
      from public.sos_alerts a
      join public.sos_alert_recipients r on r.alert_id = a.id and r.contact_user_id = me
      join public.profiles p on p.id = a.user_id
     where a.status = 'active' and a.updated_at > now() - interval '12 hours'
       and exists (select 1 from public.emergency_contacts c
                    where c.user_id = a.user_id and c.contact_user_id = me
                      and c.status = 'accepted' and c.removed_at is null)), '[]'::jsonb);
end;
$$;

-- 5. Grants ---------------------------------------------------------------------------

do $$
declare
  f text;
begin
  foreach f in array array[
    'add_emergency_contact(uuid, text, text, text)',
    'respond_emergency_contact(uuid, boolean)',
    'remove_emergency_contact(uuid)',
    'set_sos_alerts(boolean)',
    'my_emergency_contacts()',
    'start_sos(double precision, double precision, double precision, text, text, integer)',
    'update_sos_location(uuid, double precision, double precision, double precision, integer)',
    'resolve_sos(uuid, boolean)',
    'sos_for_contact(uuid)',
    'my_sos_inbox()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
