-- SOS contacts added by phone number.
-- Numbers are stored as E.164 (+234...) and matched to student accounts through profiles.phone.
-- A matched person (or one who signs up / adds the number later) gets the same accept/decline
-- request as a picked person. The adder never learns whether a number belongs to an account
-- until that person answers. At SOS time accepted app contacts get the alert with live location,
-- pending app contacts get a short nudge without location, and phone numbers are texted from
-- the student's own phone (client side).

-- 1. Phone normalisation ---------------------------------------------------------------

create or replace function public.normalize_phone(p text)
returns text
language plpgsql
immutable
parallel safe
set search_path = public
as $$
declare
  s text := regexp_replace(coalesce(p, ''), '[^0-9+]', '', 'g');
  d text;
begin
  if s = '' then return null; end if;
  if left(s, 2) = '00' then s := '+' || substr(s, 3); end if;
  d := regexp_replace(s, '[^0-9]', '', 'g');
  if left(s, 1) = '+' then
    if left(d, 4) = '2340' then d := '234' || substr(d, 5); end if;
  elsif left(d, 4) = '2340' and char_length(d) = 14 then
    d := '234' || substr(d, 5);
  elsif left(d, 3) = '234' and char_length(d) = 13 then
    d := d;
  elsif left(d, 1) = '0' and char_length(d) = 11 then
    d := '234' || substr(d, 2);
  elsif char_length(d) = 10 and left(d, 1) in ('7', '8', '9') then
    d := '234' || d;
  else
    return null;
  end if;
  if left(d, 3) = '234' and d !~ '^234[789][01][0-9]{8}$' then return null; end if;
  if d !~ '^[1-9][0-9]{7,14}$' then return null; end if;
  return '+' || d;
end;
$$;
revoke execute on function public.normalize_phone(text) from public, anon;
grant execute on function public.normalize_phone(text) to authenticated;

create index if not exists profiles_phone_norm_idx
  on public.profiles (public.normalize_phone(phone)) where phone is not null;

-- 2. Contacts: how they were added, normalised numbers ----------------------------------

alter table public.emergency_contacts
  add column if not exists added_via text not null default 'person';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'emergency_contacts_added_via_check') then
    alter table public.emergency_contacts
      add constraint emergency_contacts_added_via_check check (added_via in ('person', 'phone'));
  end if;
end $$;

update public.emergency_contacts set added_via = 'phone'
 where contact_user_id is null and added_via <> 'phone';

update public.emergency_contacts
   set phone = public.normalize_phone(phone)
 where phone is not null and public.normalize_phone(phone) is not null
   and phone <> public.normalize_phone(phone);

-- Phone-only contacts used to be marked accepted without anyone agreeing. They now wait.
update public.emergency_contacts set status = 'pending', responded_at = null
 where contact_user_id is null and status = 'accepted';

create index if not exists emergency_contacts_phone_idx
  on public.emergency_contacts (phone) where contact_user_id is null and removed_at is null;

-- Owners read phone-added rows only through my_emergency_contacts(), which hides whether the
-- number matched an account until that person accepts.
drop policy if exists "contacts read own or addressed" on public.emergency_contacts;
create policy "contacts read own or addressed" on public.emergency_contacts
  for select to authenticated
  using (
    contact_user_id = (select auth.uid())
    or (user_id = (select auth.uid()) and (added_via = 'person' or status = 'accepted'))
  );

-- 3. Add attempts (server-side daily limit) --------------------------------------------

create table if not exists public.emergency_contact_adds (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists emergency_contact_adds_user_idx
  on public.emergency_contact_adds (user_id, created_at desc);
alter table public.emergency_contact_adds enable row level security;
revoke all on public.emergency_contact_adds from public, anon, authenticated;
drop policy if exists "contact adds read own" on public.emergency_contact_adds;
create policy "contact adds read own" on public.emergency_contact_adds
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 4. Helpers -----------------------------------------------------------------------------

-- The accept/decline request a contact sees (in-app + push).
create or replace function public._ec_request_notify(p_contact uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  c public.emergency_contacts;
begin
  select * into c from public.emergency_contacts where id = p_contact;
  if not found or c.contact_user_id is null or c.status <> 'pending' or c.removed_at is not null then
    return;
  end if;
  insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, data)
  values (c.contact_user_id,
          public._person_name(c.user_id) || ' added you as an emergency contact',
          'Tap to accept or decline.',
          '/sos/contacts', 'sos', c.user_id, 'sos-request-' || c.id,
          jsonb_build_object('kind', 'sos_request', 'contact_id', c.id));
end;
$$;

-- The one student account that owns this number, or null when none or more than one claim it.
create or replace function public._ec_phone_owner(p_norm text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case when count(*) = 1 then (array_agg(pr.id))[1] end
    from public.profiles pr
   where p_norm is not null
     and pr.phone is not null
     and public.normalize_phone(pr.phone) = p_norm
     and exists (select 1 from public.student_profiles s where s.user_id = pr.id);
$$;

-- Attach waiting phone-only contacts to the account that now owns the number, and detach
-- waiting requests from a number this account no longer has.
create or replace function public._ec_link_phone(p_user uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_norm text;
  r record;
  n integer := 0;
begin
  if p_user is null then return 0; end if;
  select public.normalize_phone(pr.phone) into v_norm from public.profiles pr where pr.id = p_user;

  for r in
    select c.id from public.emergency_contacts c
     where c.contact_user_id = p_user and c.added_via = 'phone' and c.status = 'pending'
       and c.phone is distinct from v_norm
       for update
  loop
    update public.emergency_contacts set contact_user_id = null where id = r.id;
    delete from public.notifications where user_id = p_user and group_key = 'sos-request-' || r.id;
  end loop;

  if v_norm is null or public._ec_phone_owner(v_norm) is distinct from p_user then
    return 0;
  end if;

  for r in
    select c.id, c.user_id from public.emergency_contacts c
     where c.contact_user_id is null and c.removed_at is null and c.status = 'pending'
       and c.added_via = 'phone' and c.phone = v_norm and c.user_id <> p_user
     order by c.created_at
       for update
  loop
    if public.is_blocked_between(r.user_id, p_user)
       or exists (select 1 from public.emergency_contacts x
                   where x.user_id = r.user_id and x.contact_user_id = p_user) then
      continue;
    end if;
    update public.emergency_contacts set contact_user_id = p_user, requested_at = now() where id = r.id;
    perform public._ec_request_notify(r.id);
    n := n + 1;
  end loop;
  return n;
end;
$$;

create or replace function public.profiles_phone_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' and new.phone is null then return null; end if;
  if tg_op = 'UPDATE'
     and public.normalize_phone(old.phone) is not distinct from public.normalize_phone(new.phone) then
    return null;
  end if;
  begin
    perform public._ec_link_phone(new.id);
  exception when others then
    raise warning 'emergency contact link failed: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists profiles_phone_link on public.profiles;
create trigger profiles_phone_link
  after insert or update of phone on public.profiles
  for each row execute function public.profiles_phone_link();

-- At signup the profile row exists before student_profiles, so link again once it does.
create or replace function public.student_profiles_phone_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public._ec_link_phone(new.user_id);
  exception when others then
    raise warning 'emergency contact link failed: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists student_profiles_phone_link on public.student_profiles;
create trigger student_profiles_phone_link
  after insert on public.student_profiles
  for each row execute function public.student_profiles_phone_link();

-- 5. Contacts ----------------------------------------------------------------------------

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
  v_raw text := nullif(trim(coalesce(p_phone, '')), '');
  v_phone text;
  v_name text;
  v_rel text := nullif(left(trim(coalesce(p_relation, '')), 40), '');
  v_match uuid;
  v_notify boolean := false;
  ex public.emergency_contacts;
  cnt integer;
  v_id uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtext('emergency_contacts:' || me::text));

  if (select count(*) from public.emergency_contact_adds a
       where a.user_id = me and a.created_at > now() - interval '24 hours') >= 20 then
    raise exception 'Too many tries today. Try again tomorrow';
  end if;

  if v_raw is not null then
    v_phone := public.normalize_phone(v_raw);
    if v_phone is null then raise exception 'Check the phone number'; end if;
  end if;
  if p_user is null and v_phone is null then
    raise exception 'Pick a person or add a phone number';
  end if;
  if p_user = me then raise exception 'Pick someone else'; end if;

  select count(*) into cnt
    from public.emergency_contacts
   where user_id = me and removed_at is null and status <> 'declined';

  if p_user is not null then
    if not exists (select 1 from public.profiles where id = p_user)
       or public.is_blocked_between(me, p_user) then
      raise exception 'This person is not available';
    end if;
    v_name := coalesce(nullif(left(trim(coalesce(p_name, '')), 80), ''), public._person_name(p_user));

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
             name = v_name, phone = v_phone, relationship = v_rel, added_via = 'person'
       where id = ex.id;
      v_id := ex.id;
    else
      if cnt >= 5 then raise exception 'You can add up to 5 people'; end if;
      insert into public.emergency_contacts (user_id, contact_user_id, name, phone, relationship, status, added_via)
      values (me, p_user, v_name, v_phone, v_rel, 'pending', 'person')
      returning id into v_id;
    end if;
    v_notify := true;
  else
    v_name := nullif(left(trim(coalesce(p_name, '')), 80), '');
    if v_name is null then raise exception 'Add a name'; end if;
    if v_phone = public.normalize_phone((select pr.phone from public.profiles pr where pr.id = me)) then
      raise exception 'Use someone else''s number';
    end if;
    if exists (select 1 from public.emergency_contacts c
                where c.user_id = me and c.removed_at is null and c.status <> 'declined' and c.phone = v_phone) then
      raise exception 'Already added';
    end if;
    if cnt >= 5 then raise exception 'You can add up to 5 people'; end if;

    v_match := public._ec_phone_owner(v_phone);
    if v_match = me or (v_match is not null and public.is_blocked_between(me, v_match)) then
      v_match := null;
    end if;

    if v_match is not null then
      select * into ex from public.emergency_contacts where user_id = me and contact_user_id = v_match for update;
      if found then
        if ex.removed_at is null and ex.status in ('pending', 'accepted') then
          raise exception 'Already added';
        end if;
        if ex.status = 'declined' and ex.responded_at > now() - interval '7 days' then
          -- They said no recently: keep the number for texting, but do not ask them again.
          v_match := null;
        else
          update public.emergency_contacts
             set status = 'pending', removed_at = null, requested_at = now(), responded_at = null,
                 name = v_name, phone = v_phone, relationship = v_rel, added_via = 'phone'
           where id = ex.id;
          v_id := ex.id;
          v_notify := ex.status = 'declined' or ex.requested_at < now() - interval '24 hours';
        end if;
      else
        v_notify := true;
      end if;
    end if;

    if v_id is null then
      insert into public.emergency_contacts (user_id, contact_user_id, name, phone, relationship, status, added_via)
      values (me, v_match, v_name, v_phone, v_rel, 'pending', 'phone')
      returning id into v_id;
    end if;
  end if;

  insert into public.emergency_contact_adds (user_id) values (me);
  if v_notify then perform public._ec_request_notify(v_id); end if;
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
  a public.sos_alerts;
  v_by_phone boolean;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into c from public.emergency_contacts
   where id = p_id and contact_user_id = me and removed_at is null for update;
  if not found or c.status = 'declined' then raise exception 'Request not found'; end if;
  if p_accept and c.status = 'accepted' then return; end if;

  update public.emergency_contacts
     set status = case when p_accept then 'accepted' else 'declined' end, responded_at = now()
   where id = c.id;
  update public.notifications set is_read = true
   where user_id = me and group_key = 'sos-request-' || c.id and not is_read;

  v_by_phone := c.added_via = 'phone';

  if p_accept then
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, data)
    values (c.user_id,
            case when v_by_phone then c.name || ' accepted'
                 else public._person_name(me) || ' is now your emergency contact' end,
            case when v_by_phone then 'On CampusOS as ' || public._person_name(me) || '. They will get your SOS alerts.'
                 else 'They will get your SOS alerts.' end,
            '/sos/contacts', 'sos', me, 'sos-accept-' || c.id,
            jsonb_build_object('kind', 'sos_accepted'));

    -- Joining while an SOS is already running: get it straight away.
    select * into a from public.sos_alerts
     where user_id = c.user_id and status = 'active' and updated_at > now() - interval '12 hours'
     order by created_at desc limit 1;
    if found and not public.is_blocked_between(c.user_id, me) then
      insert into public.sos_alert_recipients (alert_id, contact_user_id) values (a.id, me)
      on conflict do nothing;
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, priority, data)
      values (me,
              'SOS from ' || public._person_name(c.user_id),
              coalesce(a.message, case when a.address is not null then 'Needs help near ' || a.address
                                       when a.lat is not null then 'Needs help now. Tap to see where.'
                                       else 'Needs help now. Location not available.' end),
              '/sos/' || a.id, 'sos', c.user_id, 'sos-' || a.id, 'alert',
              jsonb_build_object('kind', 'sos_start', 'alert_id', a.id));
    end if;
  elsif c.status = 'accepted' then
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, data)
    values (c.user_id, public._person_name(me) || ' left your emergency contacts',
            'Add someone else so you stay covered.', '/sos/contacts', 'sos', me, 'sos-left-' || c.id,
            jsonb_build_object('kind', 'sos_left'));
  else
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, data)
    values (c.user_id,
            case when v_by_phone then c.name else public._person_name(me) end || ' said no',
            'Add someone else so you stay covered.', '/sos/contacts', 'sos',
            case when v_by_phone then null else me end, 'sos-declined-' || c.id,
            jsonb_build_object('kind', 'sos_declined'));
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
    if c.status = 'pending' then
      delete from public.notifications where user_id = c.contact_user_id and group_key = 'sos-request-' || c.id;
    end if;
  end if;
end;
$$;

-- Everything the SOS screens need. For contacts added by phone, nothing about a matched
-- account is shown until that person accepts.
-- state: accepted | declined | waiting (picked person) | invite (added by phone, not accepted yet)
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
               'id', c.id,
               'contact_user_id', case when x.shown then c.contact_user_id end,
               'name', case when c.added_via = 'person' and c.contact_user_id is not null
                            then public._person_name(c.contact_user_id) else c.name end,
               'account_name', case when x.shown and c.added_via = 'phone' then public._person_name(c.contact_user_id) end,
               'avatar_url', case when x.shown then p.avatar_url end,
               'phone', case when c.added_via = 'phone' then c.phone
                             when c.status = 'accepted' then coalesce(c.phone, p.phone)
                             else c.phone end,
               'relationship', c.relationship, 'status', c.status,
               'added_via', c.added_via,
               'state', case when c.status = 'accepted' then 'accepted'
                             when c.status = 'declined' then 'declined'
                             when c.added_via = 'phone' then 'invite'
                             else 'waiting' end,
               'app_user', x.shown) order by c.created_at)
        from public.emergency_contacts c
        left join public.profiles p on p.id = c.contact_user_id
        cross join lateral (
          select c.contact_user_id is not null and (c.added_via = 'person' or c.status = 'accepted') as shown
        ) x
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

-- 6. SOS ---------------------------------------------------------------------------------

-- Returns: notified (accepted app contacts alerted), pending_nudged (app users who have not
-- accepted yet; told only the first name, no location), phone_contacts (numbers the phone should
-- text because they are not alerted in the app), contacts (all active contacts).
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
  v_first text;
  msg text := nullif(left(trim(coalesce(p_message, '')), 240), '');
  addr text := nullif(left(trim(coalesce(p_address, '')), 240), '');
  n integer := 0;
  k integer := 0;
  phones integer;
  total integer;
  r record;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if (p_lat is null) <> (p_lng is null) then raise exception 'Location is incomplete'; end if;
  if p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'Location is not valid';
  end if;
  perform pg_advisory_xact_lock(hashtext('sos:' || me::text));

  select count(*) filter (where c.phone is not null and not (c.status = 'accepted' and c.contact_user_id is not null)),
         count(*)
    into phones, total
    from public.emergency_contacts c
   where c.user_id = me and c.removed_at is null and c.status <> 'declined';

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
      select count(distinct nt.user_id) into k from public.notifications nt
       where nt.group_key = 'sos-nudge-' || a.id and nt.data ->> 'kind' = 'sos_nudge';
      return jsonb_build_object('id', a.id, 'notified', n, 'pending_nudged', k, 'phone_contacts', phones,
                                'contacts', total, 'existing', true);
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
  v_first := split_part(nm, ' ', 1);
  for r in
    select c.id, c.contact_user_id, c.status
      from public.emergency_contacts c
     where c.user_id = me and c.removed_at is null and c.status in ('accepted', 'pending')
       and c.contact_user_id is not null
       and not public.is_blocked_between(me, c.contact_user_id)
  loop
    if r.status = 'accepted' then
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
    else
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key, priority, data)
      values (r.contact_user_id,
              v_first || ' may need help (SOS)',
              'You were added as an emergency contact. Accept to see where they are.',
              '/sos/contacts', 'sos', null, 'sos-nudge-' || a.id, 'alert',
              jsonb_build_object('kind', 'sos_nudge', 'contact_id', r.id));
      k := k + 1;
    end if;
  end loop;

  return jsonb_build_object('id', a.id, 'notified', n, 'pending_nudged', k, 'phone_contacts', phones,
                            'contacts', total, 'existing', false);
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

  -- People who only got the nudge hear it is over too (still first name only).
  insert into public.notifications (user_id, title, body, link, category, group_key, data)
  select distinct nt.user_id,
         split_part(nm, ' ', 1) || ' is safe',
         'They marked themselves safe.',
         '/sos/contacts', 'sos', 'sos-nudge-' || a.id,
         jsonb_build_object('kind', 'sos_nudge_safe')
    from public.notifications nt
   where nt.group_key = 'sos-nudge-' || a.id and nt.data ->> 'kind' = 'sos_nudge'
     and not exists (select 1 from public.sos_alert_recipients r where r.alert_id = a.id and r.contact_user_id = nt.user_id);
  update public.notifications set is_read = true
   where group_key = 'sos-nudge-' || a.id and data ->> 'kind' = 'sos_nudge';
end;
$$;

-- 7. Signup: an optional phone number goes straight onto the profile ---------------------

create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  intent text := coalesce(nullif(meta->>'signup_intent', ''), 'student');
  kind_v text := case when meta->>'student_kind' = 'exam_prep' then 'exam_prep' else 'enrolled' end;
  exams_v text[] := coalesce(string_to_array(nullif(meta->>'exam_targets', ''), ','), '{}');
  marketing_v boolean := lower(coalesce(meta->>'marketing_opt_in', 'false')) = 'true';
  terms_v boolean := lower(coalesce(meta->>'terms_accepted', 'false')) = 'true';
  consent_ver text := coalesce(nullif(meta->>'consent_version', ''), '2026-11');
  phone_v text := left(nullif(trim(meta->>'phone'), ''), 20);
  loc_lat double precision;
  loc_lng double precision;
  p_item text;
begin
  begin
    loc_lat := nullif(meta->>'location_lat', '')::double precision;
    loc_lng := nullif(meta->>'location_lng', '')::double precision;
  exception when others then
    loc_lat := null;
    loc_lng := null;
  end;

  insert into public.profiles (
    id, full_name, first_name, last_name, preferred_name, phone,
    location_label, location_lat, location_lng, location_updated_at
  )
  values (
    new.id,
    coalesce(
      nullif(trim(meta->>'full_name'), ''),
      nullif(trim(concat(coalesce(meta->>'first_name', ''), ' ', coalesce(meta->>'last_name', ''))), ''),
      split_part(new.email, '@', 1)
    ),
    nullif(meta->>'first_name', ''),
    nullif(meta->>'last_name', ''),
    nullif(meta->>'preferred_name', ''),
    phone_v,
    nullif(meta->>'location_label', ''),
    loc_lat,
    loc_lng,
    case when loc_lat is not null then now() end
  )
  on conflict (id) do update set
    full_name = excluded.full_name,
    first_name = coalesce(excluded.first_name, public.profiles.first_name),
    last_name = coalesce(excluded.last_name, public.profiles.last_name),
    preferred_name = coalesce(excluded.preferred_name, public.profiles.preferred_name),
    phone = coalesce(excluded.phone, public.profiles.phone),
    location_label = coalesce(excluded.location_label, public.profiles.location_label),
    location_lat = coalesce(excluded.location_lat, public.profiles.location_lat),
    location_lng = coalesce(excluded.location_lng, public.profiles.location_lng),
    location_updated_at = coalesce(excluded.location_updated_at, public.profiles.location_updated_at);

  insert into public.notification_preferences (user_id, marketing_email)
  values (new.id, marketing_v)
  on conflict (user_id) do update set marketing_email = excluded.marketing_email;

  if terms_v then
    foreach p_item in array array['terms_of_service', 'privacy_notice'] loop
      insert into public.user_consents (user_id, purpose, version, granted)
      select new.id, p_item, consent_ver, true
      where not exists (
        select 1 from public.user_consents c
        where c.user_id = new.id and c.purpose = p_item and c.version = consent_ver
      );
    end loop;
  end if;

  if marketing_v then
    insert into public.user_consents (user_id, purpose, version, granted)
    select new.id, 'marketing', consent_ver, true
    where not exists (
      select 1 from public.user_consents c
      where c.user_id = new.id and c.purpose = 'marketing' and c.version = consent_ver
    );
  end if;

  if exists (
    select 1 from public.support_invites i
    where i.email = lower(new.email) and i.accepted_at is null
  ) then
    insert into public.user_roles (user_id, role)
    values (new.id, 'support')
    on conflict (user_id, role) do nothing;
    update public.support_invites
    set accepted_at = now(), user_id = new.id
    where email = lower(new.email);
    return new;
  end if;

  if intent = 'student' then
    insert into public.user_roles (user_id, role)
    values (new.id, 'student')
    on conflict (user_id, role) do nothing;

    insert into public.student_profiles (user_id, kind, exam_targets)
    values (new.id, kind_v, case when kind_v = 'exam_prep' then exams_v else '{}' end)
    on conflict (user_id) do nothing;

    insert into public.student_preferences (user_id)
    values (new.id)
    on conflict (user_id) do nothing;

    insert into public.onboarding_progress (user_id, current_step, setup_tasks)
    values (
      new.id,
      'status',
      case when kind_v = 'exam_prep'
        then array['set_exam_goal','pick_subjects','start_study_plan']
        else array['add_courses','add_timetable','set_housing_budget','set_study_goal'] end
    )
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$function$;

-- 8. Grants ------------------------------------------------------------------------------

do $$
declare
  f text;
begin
  foreach f in array array[
    '_ec_request_notify(uuid)',
    '_ec_phone_owner(text)',
    '_ec_link_phone(uuid)',
    'profiles_phone_link()',
    'student_profiles_phone_link()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'add_emergency_contact(uuid, text, text, text)',
    'respond_emergency_contact(uuid, boolean)',
    'remove_emergency_contact(uuid)',
    'my_emergency_contacts()',
    'start_sos(double precision, double precision, double precision, text, text, integer)',
    'resolve_sos(uuid, boolean)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- 9. Link numbers people already have on their profile -----------------------------------

select public._ec_link_phone(pr.id)
  from public.profiles pr
 where pr.phone is not null
   and exists (select 1 from public.student_profiles s where s.user_id = pr.id);
