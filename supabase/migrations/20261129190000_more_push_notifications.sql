-- Push notifications for events that used to happen silently.
-- Every insert into public.notifications is pushed to the person's phone by notifications_push.
-- Categories decide the sound: money -> money tone, chat/rooms/mentions -> message tone,
-- call -> ringtone, everything else -> the general tone.

-- One place to add a notification that can never break the action that caused it.
create or replace function public._push(
  p_user uuid, p_title text, p_body text, p_link text default null,
  p_category text default null, p_actor uuid default null, p_group text default null
) returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if p_user is null then return; end if;
  insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
  values (p_user, p_title, coalesce(p_body, ''), p_link, p_category, p_actor, p_group);
exception when others then
  null;
end;
$$;
revoke all on function public._push(uuid, text, text, text, text, uuid, text) from public, anon, authenticated;

create or replace function public._person_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), nullif(trim(full_name), ''), 'Someone')
    from public.profiles where id = p_user;
$$;
revoke all on function public._person_name(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- School ---

create or replace function public.trg_grade_posted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  code text;
begin
  if tg_op = 'UPDATE' and new.score is not distinct from old.score then
    return new;
  end if;
  select course_code into code from public.class_offerings where id = new.class_id;
  perform public._push(
    new.student_user_id,
    'Grade posted: ' || coalesce(code, 'your class'),
    coalesce(nullif(trim(new.label), ''), 'Result') || ' · ' || trim_scale(new.score)::text
      || coalesce(' / ' || trim_scale(new.max_score)::text, ''),
    '/study/classes', 'school'
  );
  return new;
end;
$$;
drop trigger if exists class_grades_notify on public.class_grades;
create trigger class_grades_notify after insert or update of score on public.class_grades
  for each row execute function public.trg_grade_posted();

create or replace function public.trg_class_material_posted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  code text;
  r record;
begin
  select course_code into code from public.class_offerings where id = new.class_id;
  for r in
    select e.student_user_id from public.class_enrollments e
     where e.class_id = new.class_id and coalesce(e.status, 'active') = 'active'
       and e.student_user_id is distinct from new.uploaded_by
       and public.wants_alert(e.student_user_id, 'lecture_alerts')
  loop
    perform public._push(r.student_user_id, 'New material: ' || new.title, coalesce(code, ''), '/study/classes', 'school');
  end loop;
  return new;
end;
$$;
drop trigger if exists class_materials_notify on public.class_materials;
create trigger class_materials_notify after insert on public.class_materials
  for each row execute function public.trg_class_material_posted();

create or replace function public.trg_attendance_open()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  code text;
  r record;
begin
  if new.closes_at is not null and new.closes_at < now() then
    return new;
  end if;
  select course_code into code from public.class_offerings where id = new.class_id;
  for r in
    select e.student_user_id from public.class_enrollments e
     where e.class_id = new.class_id and coalesce(e.status, 'active') = 'active'
       and e.student_user_id is distinct from new.created_by
       and public.wants_alert(e.student_user_id, 'lecture_alerts')
  loop
    perform public._push(
      r.student_user_id, 'Attendance is open',
      coalesce(code, 'Your class') || coalesce(' · ' || nullif(trim(new.label), ''), '') || ' · mark yourself present',
      '/study/classes', 'school'
    );
  end loop;
  return new;
end;
$$;
drop trigger if exists class_attendance_sessions_notify on public.class_attendance_sessions;
create trigger class_attendance_sessions_notify after insert on public.class_attendance_sessions
  for each row execute function public.trg_attendance_open();

-- ---------------------------------------------------------------- Wallet ---

create or replace function public.trg_wallet_card_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from auth.users where id = old.user_id) then
      perform public._push(old.user_id, 'Card removed', 'The card ending ' || coalesce(old.last4, '····') || ' was removed from your wallet.', '/wallet', 'money');
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    perform public._push(new.user_id, 'Card linked', coalesce(initcap(new.brand), 'Card') || ' ending ' || coalesce(new.last4, '····') || ' is now linked to your wallet.', '/wallet', 'money');
  elsif new.last4 is distinct from old.last4 then
    perform public._push(new.user_id, 'Card changed', 'Your wallet card is now ' || coalesce(initcap(new.brand), 'a card') || ' ending ' || coalesce(new.last4, '····') || '.', '/wallet', 'money');
  end if;
  return new;
end;
$$;
drop trigger if exists wallet_cards_notify on public.wallet_cards;
create trigger wallet_cards_notify after insert or update or delete on public.wallet_cards
  for each row execute function public.trg_wallet_card_changed();

create or replace function public.trg_payout_account_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if tg_op = 'UPDATE' and new.account_number is not distinct from old.account_number and new.bank_code is not distinct from old.bank_code then
    return new;
  end if;
  perform public._push(
    new.user_id,
    case when tg_op = 'INSERT' then 'Bank account saved' else 'Bank account changed' end,
    coalesce(new.bank_name, 'Your bank') || ' · ····' || right(coalesce(new.account_number, ''), 4)
      || '. If this was not you, freeze your wallet and change your password.',
    '/wallet', 'money'
  );
  return new;
end;
$$;
drop trigger if exists user_payout_accounts_notify on public.user_payout_accounts;
create trigger user_payout_accounts_notify after insert or update on public.user_payout_accounts
  for each row execute function public.trg_payout_account_changed();

create or replace function public.trg_wallet_status_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'frozen' then
      perform public._push(new.user_id, 'Wallet frozen', 'Money cannot leave your wallet until it is unfrozen.', '/wallet', 'money');
    else
      perform public._push(new.user_id, 'Wallet unfrozen', 'Your wallet is working again.', '/wallet', 'money');
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists wallets_status_notify on public.wallets;
create trigger wallets_status_notify after update of status on public.wallets
  for each row execute function public.trg_wallet_status_changed();

-- Security: a phone this account has not used before.
create or replace function public.trg_new_device()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.device_name is null then return new; end if;
  if exists (select 1 from public.device_push_tokens t where t.user_id = new.user_id and t.id <> new.id)
     and not exists (select 1 from public.device_push_tokens t where t.user_id = new.user_id and t.id <> new.id and t.device_name = new.device_name) then
    perform public._push(new.user_id, 'New device signed in', new.device_name || ' just signed in to your account. If this was not you, change your password.', '/wallet', 'money');
  end if;
  return new;
end;
$$;
drop trigger if exists device_push_tokens_new_device on public.device_push_tokens;
create trigger device_push_tokens_new_device after insert on public.device_push_tokens
  for each row execute function public.trg_new_device();

-- Money paths that used to be silent.
create or replace function public.trg_offer_withdrawn()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if old.status = 'pending' and new.status = 'cancelled' then
    perform public._push(new.student_id, case when new.inspection_id is not null then 'Offer withdrawn' else 'Payment request cancelled' end,
      '"' || new.title || '" is no longer open. You have not been charged.', '/payments', 'money');
  end if;
  return new;
end;
$$;
drop trigger if exists payment_requests_withdrawn_notify on public.payment_requests;
create trigger payment_requests_withdrawn_notify after update of status on public.payment_requests
  for each row execute function public.trg_offer_withdrawn();

create or replace function public.trg_market_cancel_withdrawn()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if old.cancel_requested_by is not null and new.cancel_requested_by is null and new.status = old.status and new.status = 'accepted' then
    perform public._market_notify_seller(new, 'Buyer kept the order', 'The buyer withdrew the cancel request for "' || new.title || '". The order is still on.');
  end if;
  return new;
end;
$$;
drop trigger if exists market_orders_cancel_withdrawn_notify on public.market_orders;
create trigger market_orders_cancel_withdrawn_notify after update of cancel_requested_by on public.market_orders
  for each row execute function public.trg_market_cancel_withdrawn();

create or replace function public.trg_tenancy_started()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  unit_title text;
begin
  if old.status = 'upcoming' and new.status = 'active' then
    select title into unit_title from public.property_units where id = new.unit_id;
    perform public._push(new.student_id, 'Your tenancy has started', coalesce(unit_title, 'Your room') || ' is yours from today. Welcome home.', '/apartment', 'money');
  end if;
  return new;
end;
$$;
drop trigger if exists tenancies_started_notify on public.tenancies;
create trigger tenancies_started_notify after update of status on public.tenancies
  for each row execute function public.trg_tenancy_started();

-- Rooms listed by saved: price drops and back on the market.
create or replace function public.trg_saved_unit_alerts()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r record;
begin
  if new.rent_base is not null and old.rent_base is not null and new.rent_base < old.rent_base then
    for r in select user_id from public.saved_units where unit_id = new.id and public.wants_alert(user_id, 'housing_alerts') loop
      perform public._push(r.user_id, 'Price dropped on a room you saved',
        new.title || ' now costs ₦' || to_char(new.rent_base, 'FM999,999,999,990') || ' (was ₦' || to_char(old.rent_base, 'FM999,999,999,990') || ').',
        '/housing/' || new.id, 'general', null, 'unit_price_' || new.id);
    end loop;
  elsif new.status = 'available' and old.status is distinct from 'available' and coalesce(new.is_published, true) then
    for r in select user_id from public.saved_units where unit_id = new.id and public.wants_alert(user_id, 'housing_alerts') loop
      perform public._push(r.user_id, 'A room you saved is available', new.title || ' can be booked again.',
        '/housing/' || new.id, 'general', null, 'unit_open_' || new.id);
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists property_units_saved_alerts on public.property_units;
create trigger property_units_saved_alerts after update of rent_base, status on public.property_units
  for each row execute function public.trg_saved_unit_alerts();

-- ---------------------------------------------------------------- Social ---

create or replace function public.trg_connection_accepted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  other uuid;
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' and new.requested_by is not null then
    other := case when new.requested_by = new.user_a then new.user_b else new.user_a end;
    perform public._push(new.requested_by, public._person_name(other) || ' accepted your request', 'You are now connected.', '/people/' || other, 'mentions', other);
  end if;
  return new;
end;
$$;
drop trigger if exists connections_accepted_notify on public.connections;
create trigger connections_accepted_notify after update of status on public.connections
  for each row execute function public.trg_connection_accepted();

create or replace function public.trg_message_request_accepted()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    perform public._push(new.sender_id, public._person_name(new.recipient_id) || ' accepted your message request', 'You can chat now.',
      case when new.conversation_id is not null then '/inbox/' || new.conversation_id else '/inbox' end, 'chat', new.recipient_id);
  end if;
  return new;
end;
$$;
drop trigger if exists message_requests_accepted_notify on public.message_requests;
create trigger message_requests_accepted_notify after update of status on public.message_requests
  for each row execute function public.trg_message_request_accepted();

create or replace function public.trg_room_role_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  room_title text;
begin
  if new.role is distinct from old.role and new.status = 'active' then
    select title into room_title from public.rooms where id = new.room_id;
    perform public._push(new.user_id,
      case when new.role = 'member' then 'Your role changed' else 'You are now ' || (case when new.role = 'admin' then 'an admin' else 'the owner' end) end,
      coalesce(room_title, 'A room') || ' · you are now ' || new.role || '.', '/rooms/' || new.room_id, 'rooms');
  end if;
  return new;
end;
$$;
drop trigger if exists room_members_role_notify on public.room_members;
create trigger room_members_role_notify after update of role on public.room_members
  for each row execute function public.trg_room_role_changed();

-- ---------------------------------------------------------------- Business ---

create or replace function public.trg_boost_ended()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if old.status = 'active' and new.status in ('expired', 'cancelled') then
    perform public.notify_business_team(new.business_id,
      case when new.status = 'expired' then 'Your boost has ended' else 'Your boost was cancelled' end,
      'Boost again to keep your listing near the top.', '/listings');
  end if;
  return new;
end;
$$;
drop trigger if exists listing_boosts_ended_notify on public.listing_boosts;
create trigger listing_boosts_ended_notify after update of status on public.listing_boosts
  for each row execute function public.trg_boost_ended();

-- ---------------------------------------------------------------- Calls ---
-- A call invite rings the invitee's phone with the call ringtone; a call nobody answered
-- leaves a "Missed call" in the message tone.

create or replace function public.trg_call_invite()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.call_sessions;
begin
  if new.role <> 'invitee' or new.status <> 'ringing' then
    return new;
  end if;
  select * into s from public.call_sessions where id = new.call_id;
  if not found or s.status <> 'ringing' then
    return new;
  end if;
  perform public._push(
    new.user_id,
    public._person_name(s.caller_id) || case when s.media_type = 'video' then ' is video calling' else ' is calling' end,
    coalesce(s.title, 'Incoming call'),
    case when s.conversation_id is not null then '/inbox/' || s.conversation_id else '/notifications' end,
    'call', s.caller_id, 'call_' || s.id
  );
  return new;
end;
$$;
drop trigger if exists call_participants_invite_notify on public.call_participants;
create trigger call_participants_invite_notify after insert on public.call_participants
  for each row execute function public.trg_call_invite();

create or replace function public.trg_call_missed()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r record;
begin
  if new.status = 'missed' and old.status is distinct from 'missed' then
    for r in select user_id from public.call_participants where call_id = new.id and role = 'invitee' loop
      perform public._push(r.user_id, 'Missed call', public._person_name(new.caller_id) || ' tried to reach you.',
        case when new.conversation_id is not null then '/inbox/' || new.conversation_id else '/notifications' end,
        'chat', new.caller_id, 'call_' || new.id);
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists call_sessions_missed_notify on public.call_sessions;
create trigger call_sessions_missed_notify after update of status on public.call_sessions
  for each row execute function public.trg_call_missed();
