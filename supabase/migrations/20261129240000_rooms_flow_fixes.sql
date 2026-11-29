-- Study rooms: fixes found while auditing the join / pay / refund / leave flow.
--  * Room alerts for the tutor business go to the owner and managers only (staff cannot open /rooms or /earnings).
--  * Leaving, refunds, expiry and removal also apply to room admins, and also take people out of the room's study groups.
--  * Waitlist: open offers hold their seat, several seats can be offered at once, offers are not repeated forever,
--    and a bigger capacity offers the new seats.
--  * Removing a student while their payment is still held refunds it; banning does not. The student is told.
--  * Closing a room is final, refunds payments still held, and tells members. Pausing / reopening tells members.
--    A room paused by CampusOS staff cannot be reopened by the tutor.
--  * Renewals never charge more than the room's current price and stop charging when a room becomes free.
--  * Students get a heads-up before access ends when auto-renew is off.
--  * A refund for a renewal is allowed if the student has not attended since that payment.
--  * Paused rooms stay visible to members ("My rooms", invite links, room page).
--  * Statements and the dashboard show the CampusOS fee and net income.

-- Owner + managers of a tutor business (staff cannot open room pages).
create or replace function public._room_notify_team(p_business uuid, p_title text, p_body text, p_link text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  uid uuid;
begin
  perform set_config('campusos.app_audience', 'business', true);
  for uid in
    select b.owner_user_id from public.business_profiles b where b.id = p_business
    union
    select m.user_id from public.business_members m where m.business_id = p_business and m.role = 'manager'
  loop
    perform public.notify_user(uid, p_title, p_body, p_link);
  end loop;
  perform set_config('campusos.app_audience', '', true);
end;
$$;
revoke all on function public._room_notify_team(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.room_join(p_room uuid, p_pin text default null::text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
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
  had_row boolean;
  open_offers int;
  my_name text;
begin
  if me is null then raise exception 'Sign in to join'; end if;
  select * into r from public.rooms where id = p_room for update;
  if not found or r.status <> 'published' then raise exception 'This room is not open right now'; end if;
  select * into biz from public.business_profiles where id = r.business_id;
  if biz.owner_user_id = me then raise exception 'You run this room'; end if;
  select * into mem from public.room_members where room_id = p_room and user_id = me;
  had_row := found;
  if had_row and mem.status = 'active' then return jsonb_build_object('status', 'joined'); end if;
  if had_row and mem.status = 'banned' then raise exception 'You cannot join this room'; end if;
  problem := public.room_audience_problem(r, me);
  if problem is not null then raise exception '%', problem; end if;
  if not public.tutor_plan_ok(r.business_id) then raise exception 'This room is paused by the tutor'; end if;

  has_offer := had_row and mem.status = 'waitlist' and mem.offer_until is not null and mem.offer_until > now();
  -- Seats offered to people on the waitlist are held for them until the offer runs out.
  select count(*) into open_offers from public.room_members m
   where m.room_id = p_room and m.status = 'waitlist' and m.offer_until > now() and m.user_id <> me;
  if r.capacity is not null and r.member_count + open_offers >= r.capacity and not has_offer then
    insert into public.room_members (room_id, user_id, role, status)
    values (p_room, me, 'member', 'waitlist')
    on conflict (room_id, user_id) do update set status = 'waitlist', offer_until = null, role = 'member', joined_at = now()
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
  perform public._room_notify_team(r.business_id, 'New member in ' || r.title, my_name || ' joined' || case when v_price > 0 then ' (₦' || v_price::text || ')' else '' end || '.', '/rooms/' || r.id);
  perform public.notify_user(me, 'You joined ' || r.title, 'Open the room to chat and see the next class.', '/rooms/' || r.id);
  return jsonb_build_object('status', 'joined', 'paid', v_price);
end;
$$;

create or replace function public.room_leave(p_room uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from public.room_members where room_id = p_room and user_id = auth.uid() and role = 'owner') then
    raise exception 'You run this room. Close it from the business portal instead.';
  end if;
  update public.room_members set status = 'left', role = 'member', offer_until = null
   where room_id = p_room and user_id = auth.uid() and role <> 'owner' and status in ('active', 'waitlist');
  update public.room_subscriptions set status = 'cancelled', auto_renew = false, cancelled_at = now()
   where room_id = p_room and user_id = auth.uid() and status in ('active', 'past_due');
end;
$$;

create or replace function public._room_refund(p_payment uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path to 'public'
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
  update public.room_members set status = 'removed', role = 'member', offer_until = null
   where room_id = p.room_id and user_id = p.payer_id and role <> 'owner' and status in ('active', 'waitlist');
  perform public.notify_user(p.payer_id, 'Refund sent', '₦' || p.amount::text || ' for "' || r.title || '" is back in your wallet.', '/wallet');
  perform public._room_notify_team(r.business_id, 'Refund issued', '₦' || p.amount::text || ' was refunded for ' || r.title || ' (' || coalesce(p_reason, 'refund') || ').', '/rooms/' || r.id || '?tab=members');
end;
$$;
revoke all on function public._room_refund(uuid, text) from public, anon, authenticated;

create or replace function public.room_offer_seat(p_room uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.rooms;
  open_offers int;
  free_seats int;
  nxt record;
begin
  select * into r from public.rooms where id = p_room;
  if not found or r.capacity is null or r.status <> 'published' then return; end if;
  select count(*) into open_offers from public.room_members m
   where m.room_id = p_room and m.status = 'waitlist' and m.offer_until > now();
  free_seats := r.capacity - r.member_count - open_offers;
  if free_seats <= 0 then return; end if;
  -- One offer per person: someone who let an offer run out can still join if a seat is free, but is not chased again.
  for nxt in
    select m.user_id from public.room_members m
     where m.room_id = p_room and m.status = 'waitlist' and m.offer_until is null
     order by m.joined_at
     limit free_seats
  loop
    update public.room_members set offer_until = now() + interval '1 hour' where room_id = p_room and user_id = nxt.user_id;
    perform public.notify_user(nxt.user_id, 'A seat opened in ' || r.title, 'Join within an hour to keep your place.', '/rooms/' || p_room);
  end loop;
end;
$$;
revoke all on function public.room_offer_seat(uuid) from public, anon, authenticated;

create or replace function public.room_members_sync()
returns trigger
language plpgsql
security definer
set search_path to 'public'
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
  if v_was_active and coalesce(v_status, 'deleted') <> 'active' then
    -- Out of the room means out of its study groups and their chats too.
    delete from public.conversation_participants cp
     using public.room_groups g
     where g.room_id = v_room and cp.conversation_id = g.conversation_id and cp.user_id = v_user;
    delete from public.room_group_members gm
     using public.room_groups g
     where g.room_id = v_room and gm.group_id = g.id and gm.user_id = v_user;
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

create or replace function public.remove_room_member(p_room uuid, p_user uuid, p_ban boolean default false)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.rooms;
  m public.room_members;
  p public.room_payments;
begin
  if not public.can_manage_room(p_room) then raise exception 'Not allowed'; end if;
  select * into r from public.rooms where id = p_room;
  select * into m from public.room_members where room_id = p_room and user_id = p_user;
  if not found or m.role = 'owner' then raise exception 'That person is not a student in this room'; end if;
  if p_user = auth.uid() then raise exception 'Use Leave room instead'; end if;
  if m.role = 'admin' and not (public.can_manage_business(r.business_id) or public.is_staff()) then
    raise exception 'Only the tutor can remove a room admin';
  end if;
  if not p_ban then
    select * into p from public.room_payments
     where room_id = p_room and payer_id = p_user and status = 'pending'
     order by created_at desc limit 1;
    if found then perform public._room_refund(p.id, 'Removed by the tutor'); end if;
  end if;
  update public.room_members set status = case when p_ban then 'banned' else 'removed' end, role = 'member', offer_until = null
   where room_id = p_room and user_id = p_user;
  update public.room_subscriptions set status = 'cancelled', auto_renew = false, cancelled_at = now()
   where room_id = p_room and user_id = p_user and status in ('active', 'past_due');
  perform public.notify_user(p_user,
    case when p_ban then 'You were banned from ' else 'You were removed from ' end || r.title,
    case when p_ban then 'The tutor removed you and you cannot rejoin this room.' else 'The tutor removed you from this room. You will not be charged again.' end,
    '/rooms/' || p_room);
end;
$$;

create or replace function public.set_room_status(p_room uuid, p_status text)
returns rooms
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.rooms;
  p public.room_payments;
  v_staff_only boolean;
begin
  select * into r from public.rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if not (public.can_manage_business(r.business_id) or public.is_staff()) then raise exception 'Not allowed'; end if;
  if p_status not in ('published', 'paused', 'closed') then raise exception 'Invalid status'; end if;
  if r.status = p_status then return r; end if;
  if r.status = 'closed' then raise exception 'This room is closed for good. Create a new room instead.'; end if;
  v_staff_only := public.is_staff() and not exists (
    select 1 from public.business_profiles b where b.id = r.business_id and b.owner_user_id = auth.uid()
  ) and not exists (
    select 1 from public.business_members bm where bm.business_id = r.business_id and bm.user_id = auth.uid() and bm.role = 'manager'
  );
  if r.status = 'paused' and r.paused_reason = 'staff' and p_status = 'published' and not public.is_staff() then
    raise exception 'CampusOS paused this room. Contact support to open it again.';
  end if;
  if p_status = 'published' and not public.tutor_plan_ok(r.business_id) then
    raise exception 'Pay your CampusOS plan to open rooms';
  end if;
  update public.rooms set
    status = p_status,
    paused_reason = case when p_status = 'paused' then (case when v_staff_only then 'staff' else 'owner' end) else null end,
    published_at = coalesce(published_at, case when p_status = 'published' then now() end)
  where id = p_room returning * into r;

  if p_status = 'paused' then
    perform public._room_notify_members(p_room, r.title || ' is paused', 'No new classes for now. Your access and chat are safe.', '/rooms/' || p_room, true);
  elsif p_status = 'published' then
    perform public._room_notify_members(p_room, r.title || ' is open again', 'Classes and joining are back on.', '/rooms/' || p_room, true);
    perform public.room_offer_seat(p_room);
  elsif p_status = 'closed' then
    perform public._room_notify_members(p_room, r.title || ' has closed',
      'The tutor closed this room. You will not be charged again' || case when r.billing = 'monthly' then ', and recent payments still on hold are refunded.' else '.' end,
      '/rooms/' || p_room, true);
    for p in select * from public.room_payments where room_id = p_room and status = 'pending' loop
      perform public._room_refund(p.id, 'Room closed');
    end loop;
    update public.room_subscriptions set status = 'cancelled', auto_renew = false, cancelled_at = now()
     where room_id = p_room and status in ('active', 'past_due');
    update public.room_members set status = 'left', offer_until = null where room_id = p_room and status = 'waitlist';
  end if;
  return r;
end;
$$;

create or replace function public.review_room(p_room uuid, p_rating integer, p_comment text default ''::text)
returns room_reviews
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  rv public.room_reviews;
  r public.rooms;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into r from public.rooms where id = p_room;
  if not found then raise exception 'Room not found'; end if;
  if not exists (select 1 from public.room_session_attendance a where a.room_id = p_room and a.user_id = auth.uid()) then
    raise exception 'Attend at least one class before reviewing';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Choose 1 to 5 stars'; end if;
  insert into public.room_reviews (room_id, user_id, rating, comment)
  values (p_room, auth.uid(), p_rating, left(coalesce(trim(p_comment), ''), 1000))
  on conflict (room_id, user_id) do update set rating = excluded.rating, comment = excluded.comment, updated_at = now()
  returning * into rv;
  perform public._room_notify_team(r.business_id, 'New review', p_rating || ' stars for ' || r.title, '/rooms/' || p_room || '?tab=reviews');
  return rv;
end;
$$;

create or replace function public.reply_room_review(p_room uuid, p_user uuid, p_reply text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.rooms;
  v_text text := left(trim(coalesce(p_reply, '')), 1000);
begin
  select * into r from public.rooms where id = p_room;
  if not found or not (public.can_manage_business(r.business_id) or public.is_staff()) then
    raise exception 'Only the tutor can reply';
  end if;
  if v_text = '' then raise exception 'Write a reply first'; end if;
  update public.room_reviews set tutor_reply = v_text, replied_at = now() where room_id = p_room and user_id = p_user;
  if not found then raise exception 'Review not found'; end if;
  perform public.notify_user(p_user, 'The tutor replied to your review', r.title || ': ' || left(v_text, 140), '/rooms/' || p_room);
end;
$$;

create or replace function public.schedule_room_session(p_room uuid, p_title text, p_at timestamp with time zone, p_minutes integer default 60, p_mode text default 'video'::text)
returns room_sessions
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.room_sessions;
  v_status text;
begin
  if not public.can_manage_room(p_room) then raise exception 'Not allowed'; end if;
  select status into v_status from public.rooms where id = p_room;
  if v_status = 'closed' then raise exception 'This room is closed'; end if;
  if p_at is null or p_at < now() - interval '10 minutes' then raise exception 'Pick a time in the future'; end if;
  if coalesce(nullif(p_mode, ''), 'video') not in ('voice', 'video') then raise exception 'Choose voice or video'; end if;
  insert into public.room_sessions (room_id, title, mode, scheduled_at, ends_at)
  values (p_room, coalesce(nullif(trim(p_title), ''), 'Class'), coalesce(nullif(p_mode, ''), 'video'), p_at, p_at + make_interval(mins => greatest(10, least(coalesce(p_minutes, 60), 360))))
  returning * into s;
  perform public._room_notify_members(p_room, 'Class scheduled', s.title || ' · ' || to_char(p_at at time zone 'Africa/Lagos', 'Dy DD Mon, HH24:MI'), '/rooms/' || p_room, true);
  return s;
end;
$$;

create or replace function public.end_room_session(p_session uuid)
returns room_sessions
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.room_sessions;
begin
  select * into s from public.room_sessions where id = p_session for update;
  if not found or not public.can_manage_room(s.room_id) then raise exception 'Not allowed'; end if;
  if s.status = 'ended' then return s; end if;
  if s.status <> 'live' then raise exception 'This class has not started. Cancel it instead.'; end if;
  update public.room_sessions set status = 'ended', ended_at = now() where id = p_session returning * into s;
  return s;
end;
$$;

create or replace function public.cancel_room_session(p_session uuid, p_reason text default null::text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.room_sessions;
begin
  select * into s from public.room_sessions where id = p_session for update;
  if not found or not public.can_manage_room(s.room_id) then raise exception 'Not allowed'; end if;
  if s.status not in ('scheduled', 'live') then raise exception 'This class is already over'; end if;
  update public.room_sessions set status = 'cancelled', ended_at = case when s.status = 'live' then now() else ended_at end,
         notes = coalesce(nullif(trim(p_reason), ''), notes)
   where id = p_session;
  perform public._room_notify_members(s.room_id, 'Class cancelled',
    s.title || ' on ' || to_char(s.scheduled_at at time zone 'Africa/Lagos', 'Dy DD Mon, HH24:MI') || ' was cancelled.' || coalesce(' ' || nullif(trim(p_reason), ''), ''),
    '/rooms/' || s.room_id, true);
end;
$$;

create or replace function public.room_request_refund(p_room uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  p public.room_payments;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into p from public.room_payments
   where room_id = p_room and payer_id = auth.uid() and status = 'pending'
   order by created_at desc limit 1;
  if not found then raise exception 'Nothing to refund. The payment may already be with the tutor.'; end if;
  if p.created_at < now() - make_interval(hours => public.setting_num('room_refund_hours', 24)::int) then
    raise exception 'The refund window has closed';
  end if;
  if exists (select 1 from public.room_session_attendance a where a.room_id = p_room and a.user_id = auth.uid() and a.joined_at >= p.created_at) then
    raise exception 'You already attended a class in this room';
  end if;
  perform public._room_refund(p.id, 'Student request');
end;
$$;

create or replace function public.room_detail(p_room uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  me uuid := auth.uid();
  r public.rooms;
  b public.business_profiles;
  m public.room_members;
  sub public.room_subscriptions;
  pay public.room_payments;
  v_manage boolean;
  v_member boolean;
  v_problem text;
  v_refund boolean := false;
  v_position int;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into r from public.rooms where id = p_room;
  if not found then raise exception 'Room not found'; end if;
  v_manage := public.can_manage_room(p_room);
  v_member := public.is_room_member(p_room, me);
  if r.status not in ('published', 'paused') and not v_manage and not v_member and not public.is_staff() then raise exception 'Room not found'; end if;
  select * into b from public.business_profiles where id = r.business_id;
  select * into m from public.room_members where room_id = p_room and user_id = me;
  select * into sub from public.room_subscriptions where room_id = p_room and user_id = me and status in ('active', 'past_due') order by created_at desc limit 1;
  v_problem := case when v_manage or v_member then null else public.room_audience_problem(r, me) end;
  if v_member then
    select * into pay from public.room_payments where room_id = p_room and payer_id = me and status = 'pending' order by created_at desc limit 1;
    v_refund := found
      and pay.created_at >= now() - make_interval(hours => public.setting_num('room_refund_hours', 24)::int)
      and not exists (select 1 from public.room_session_attendance a where a.room_id = p_room and a.user_id = me and a.joined_at >= pay.created_at);
  end if;
  if m.status = 'waitlist' then
    select count(*) into v_position from public.room_members w where w.room_id = p_room and w.status = 'waitlist' and w.joined_at <= m.joined_at;
  end if;
  return jsonb_build_object(
    'id', r.id, 'slug', r.slug, 'title', r.title, 'summary', r.summary, 'description', r.description, 'cover_url', r.cover_url,
    'category', r.category, 'subject', r.subject, 'topics', r.topics, 'format', r.format, 'audience_type', r.audience_type,
    'level', r.level, 'billing', r.billing, 'price', r.price, 'capacity', r.capacity, 'member_count', r.member_count,
    'rating_avg', r.rating_avg, 'rating_count', r.rating_count, 'rules', r.rules, 'chat_policy', r.chat_policy,
    'files_policy', r.files_policy, 'status', r.status, 'paused_reason', r.paused_reason, 'members_can_group', r.members_can_group,
    'invite_code', case when v_member or v_manage then r.invite_code end,
    'conversation_id', case when v_member or v_manage then r.conversation_id end,
    'full', (r.capacity is not null and r.member_count >= r.capacity),
    'tutor', jsonb_build_object('id', b.id, 'name', b.display_name, 'logo', b.logo_url, 'level', b.tutor_level, 'verification', b.verification_level),
    'me', jsonb_build_object(
      'status', coalesce(m.status, 'none'), 'role', m.role, 'joined_at', m.joined_at,
      'auto_renew', sub.auto_renew, 'period_end', sub.current_period_end, 'sub_status', sub.status, 'can_refund', v_refund,
      'offer_until', case when m.status = 'waitlist' and m.offer_until > now() then m.offer_until end,
      'waitlist_position', v_position,
      'refund_hours', public.setting_num('room_refund_hours', 24),
      'attended', exists (select 1 from public.room_session_attendance a where a.room_id = p_room and a.user_id = me),
      'reviewed', exists (select 1 from public.room_reviews rv where rv.room_id = p_room and rv.user_id = me)),
    'can_manage', v_manage,
    'problem', v_problem,
    'schedule', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'weekday', s.weekday, 'on_date', s.on_date,
                'start_time', s.start_time, 'duration_min', s.duration_min, 'mode', s.mode) order by s.weekday nulls last, s.on_date, s.start_time)
              from public.room_schedule s where s.room_id = p_room and s.active), '[]'::jsonb)
  );
end;
$$;

create or replace function public.discover_rooms(p_search text default null::text, p_category text default null::text, p_price text default null::text, p_section text default 'all'::text, p_limit integer default 20, p_offset integer default 0)
returns table(id uuid, slug text, title text, summary text, cover_url text, category text, subject text, price numeric, billing text, member_count integer, capacity integer, rating_avg numeric, rating_count integer, tutor_name text, tutor_logo text, verification_level text, featured boolean, audience_type text, joined boolean, "full" boolean, next_session timestamp with time zone, created_at timestamp with time zone)
language plpgsql
stable
security definer
set search_path to 'public'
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
   where (r.status = 'published' or (p_section = 'mine' and r.status = 'paused'))
     and (public.is_staff() or p_section = 'mine' or public.room_audience_problem(r, me) is null)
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

create or replace function public.rooms_sync_plan()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.rooms;
  n integer := 0;
begin
  for r in select * from public.rooms where status = 'published' and not public.tutor_plan_ok(business_id) loop
    update public.rooms set status = 'paused', paused_reason = 'plan' where id = r.id;
    perform public._room_notify_team(r.business_id, 'Your rooms are paused', 'Pay your CampusOS plan to open "' || r.title || '" again.', '/plan');
    perform public._room_notify_members(r.id, r.title || ' is paused', 'The tutor is sorting out their plan. Your access is safe.', '/rooms/' || r.id, true);
    n := n + 1;
  end loop;
  for r in select * from public.rooms where status = 'paused' and paused_reason = 'plan' and public.tutor_plan_ok(business_id) loop
    update public.rooms set status = 'published', paused_reason = null where id = r.id;
    perform public._room_notify_members(r.id, r.title || ' is open again', 'Classes and joining are back on.', '/rooms/' || r.id, true);
    n := n + 1;
  end loop;
  return n;
end;
$$;

create or replace function public.generate_tutor_statements()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  b record;
  m date := (date_trunc('month', now()) - interval '1 month')::date;
  data jsonb;
  n integer := 0;
begin
  for b in select id from public.business_profiles where business_type::text = 'tutor' loop
    data := public.tutor_statement_data(b.id, m);
    continue when (data ->> 'gross')::numeric = 0 and (data ->> 'refunded')::numeric = 0;
    insert into public.tutor_statements (business_id, month, data) values (b.id, m, data) on conflict (business_id, month) do nothing;
    if found then
      perform public._room_notify_team(b.id, 'Your statement is ready', 'Room income for ' || trim(to_char(m, 'Month YYYY')) || ': ₦' || (data ->> 'net') || ' after fees', '/earnings?month=' || to_char(m, 'YYYY-MM'));
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

create or replace function public.room_renew_due()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.room_subscriptions;
  r public.rooms;
  n integer := 0;
  grace integer := public.setting_num('room_grace_days', 3)::int;
  v_price numeric;
begin
  -- Heads-up two days before the period ends.
  for s in
    select x.* from public.room_subscriptions x join public.rooms rr on rr.id = x.room_id
     where x.status = 'active' and x.price > 0 and rr.billing = 'monthly' and rr.status <> 'closed'
       and x.current_period_end between now() and now() + interval '2 days' and x.reminded_at is null
  loop
    select * into r from public.rooms where id = s.room_id;
    v_price := least(s.price, r.price);
    if s.auto_renew then
      perform public.notify_user(s.user_id, 'Room renews soon', '₦' || v_price::text || ' for "' || r.title || '" will be taken from your wallet on ' || to_char(s.current_period_end at time zone 'Africa/Lagos', 'DD Mon') || '. Keep enough balance.', '/rooms/' || r.id);
    else
      perform public.notify_user(s.user_id, 'Room access ends soon', 'Your access to "' || r.title || '" ends on ' || to_char(s.current_period_end at time zone 'Africa/Lagos', 'DD Mon') || '. Turn on auto-renew in the room to stay.', '/rooms/' || r.id);
    end if;
    update public.room_subscriptions set reminded_at = now() where id = s.id;
  end loop;

  for s in
    select * from public.room_subscriptions
     where status in ('active', 'past_due') and price > 0 and current_period_end <= now()
     for update skip locked
  loop
    select * into r from public.rooms where id = s.room_id;
    if r.billing = 'free' then
      -- The room became free: stop charging, keep the seat.
      update public.room_subscriptions set status = 'cancelled', auto_renew = false, cancelled_at = now() where id = s.id;
      continue;
    end if;
    if not s.auto_renew or r.status = 'closed' then
      update public.room_subscriptions set status = 'expired' where id = s.id;
      update public.room_members set status = 'expired', role = 'member' where room_id = s.room_id and user_id = s.user_id and role <> 'owner' and status = 'active';
      perform public.notify_user(s.user_id, 'Your room access ended', 'Rejoin "' || r.title || '" any time.', '/rooms/' || r.id);
      continue;
    end if;
    v_price := least(s.price, r.price);
    begin
      perform public.wallet_apply(s.user_id, -v_price, 'spend', 'room', 'room', r.id, 'room_renew_' || s.id || '_' || to_char(s.current_period_end, 'YYYYMMDD'), 'Room renewal: ' || r.title);
      update public.room_subscriptions
         set status = 'active', price = v_price, current_period_end = current_period_end + interval '30 days', reminded_at = null
       where id = s.id;
      perform public._room_credit_tutor(r, s.id, s.user_id, v_price, 'renew', 'room_pay_' || s.id || '_' || to_char(s.current_period_end, 'YYYYMMDD'));
      n := n + 1;
    exception when others then
      if s.current_period_end + make_interval(days => grace) <= now() then
        update public.room_subscriptions set status = 'expired', auto_renew = false where id = s.id;
        update public.room_members set status = 'expired', role = 'member' where room_id = s.room_id and user_id = s.user_id and role <> 'owner' and status = 'active';
        perform public.notify_user(s.user_id, 'You left ' || r.title, 'Your wallet could not cover the renewal. Rejoin any time.', '/rooms/' || r.id);
      elsif s.status <> 'past_due' then
        update public.room_subscriptions set status = 'past_due' where id = s.id;
        perform public.notify_user(s.user_id, 'Renewal failed', 'Top up your wallet by ₦' || v_price::text || ' to stay in "' || r.title || '". You have ' || grace || ' days.', '/wallet');
      end if;
    end;
  end loop;
  return n;
end;
$$;

create or replace function public.room_session_reminders()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.room_sessions;
  r public.rooms;
  v_room uuid;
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
  -- Seats freed while offers ran out go to the next person waiting.
  for v_room in
    select distinct m.room_id from public.room_members m join public.rooms rr on rr.id = m.room_id
     where m.status = 'waitlist' and m.offer_until is null and rr.status = 'published' and rr.capacity is not null and rr.member_count < rr.capacity
  loop
    perform public.room_offer_seat(v_room);
  end loop;
  return n;
end;
$$;

create or replace function public.save_room(p_room uuid, p_business uuid, p jsonb)
returns rooms
language plpgsql
security definer
set search_path to 'public'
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
  if p_room is not null and r.status = 'closed' then raise exception 'This room is closed. Create a new room instead.'; end if;
  if nullif(p ->> 'capacity', '') is not null and (nullif(p ->> 'capacity', '')::int < 2 or nullif(p ->> 'capacity', '')::int > 5000) then
    raise exception 'Seats must be between 2 and 5000';
  end if;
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
    -- More seats (or no limit) can let people off the waitlist.
    perform public.room_offer_seat(r.id);
    if r.capacity is null and r.status = 'published' then
      perform public.notify_user(m.user_id, 'A seat opened in ' || r.title, 'Join within an hour to keep your place.', '/rooms/' || r.id)
        from public.room_members m where m.room_id = r.id and m.status = 'waitlist' and m.offer_until is null;
      update public.room_members set offer_until = now() + interval '1 hour'
       where room_id = r.id and status = 'waitlist' and offer_until is null;
    end if;
  end if;
  return r;
end;
$$;

create or replace function public.join_room_group(p_group uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.room_groups;
begin
  select * into g from public.room_groups where id = p_group for update;
  if not found or not public.is_room_member(g.room_id) then raise exception 'Join the room first'; end if;
  if exists (select 1 from public.room_group_members where group_id = p_group and user_id = auth.uid()) then return; end if;
  if (select count(*) from public.room_group_members where group_id = p_group) >= g.max_members then raise exception 'This group is full'; end if;
  insert into public.room_group_members (group_id, user_id) values (p_group, auth.uid()) on conflict do nothing;
  insert into public.conversation_participants (conversation_id, user_id, role, last_read_at) values (g.conversation_id, auth.uid(), 'member', now()) on conflict do nothing;
end;
$$;

create or replace function public.set_room_auto_renew(p_room uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.room_subscriptions set auto_renew = p_on, reminded_at = case when p_on then reminded_at else null end
   where room_id = p_room and user_id = auth.uid() and status in ('active', 'past_due') and price > 0;
  if not found then raise exception 'You have no paid membership in this room'; end if;
end;
$$;

create or replace function public.tutor_statement_data(p_business uuid, p_month date)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  with pays as (
    select rp.*,
           coalesce((select -be.amount from public.business_entries be where be.reference = 'room_fee_' || rp.id::text),
                    case when rp.status = 'pending' then round(rp.amount * public.setting_num('room_share_pct', 0) / 100, 2) else 0 end) as fee
      from public.room_payments rp
     where rp.business_id = p_business
       and rp.created_at >= date_trunc('month', p_month) and rp.created_at < date_trunc('month', p_month) + interval '1 month'
  )
  select jsonb_build_object(
    'month', to_char(date_trunc('month', p_month), 'YYYY-MM'),
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object('room_id', r.id, 'title', r.title, 'payments', x.cnt, 'gross', x.gross, 'refunded', x.refunded, 'fee', x.fee, 'net', x.gross - x.fee) order by x.gross desc)
        from public.rooms r
        join lateral (
          select count(*) filter (where p.status <> 'refunded') as cnt,
                 coalesce(sum(p.amount) filter (where p.status <> 'refunded'), 0) as gross,
                 coalesce(sum(p.amount) filter (where p.status = 'refunded'), 0) as refunded,
                 coalesce(sum(p.fee) filter (where p.status <> 'refunded'), 0) as fee
            from pays p where p.room_id = r.id
        ) x on x.cnt > 0 or x.refunded > 0
       where r.business_id = p_business), '[]'::jsonb),
    'gross', coalesce((select sum(amount) from pays where status <> 'refunded'), 0),
    'refunded', coalesce((select sum(amount) from pays where status = 'refunded'), 0),
    'fee', coalesce((select sum(fee) from pays where status <> 'refunded'), 0),
    'net', coalesce((select sum(amount - fee) from pays where status <> 'refunded'), 0),
    'pending', coalesce((select sum(amount) from pays where status = 'pending'), 0),
    'fee_pct', public.setting_num('room_share_pct', 0)
  );
$$;

create or replace function public.tutor_dashboard(p_business uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if not (public.can_manage_business(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'rooms', (select count(*) from public.rooms where business_id = p_business and status in ('published', 'paused', 'draft')),
    'published', (select count(*) from public.rooms where business_id = p_business and status = 'published'),
    'members', (select coalesce(sum(member_count), 0) from public.rooms where business_id = p_business and status in ('published', 'paused')),
    'pending', (select coalesce(sum(amount), 0) from public.room_payments where business_id = p_business and status = 'pending'),
    'released', (select coalesce(sum(amount), 0) from public.room_payments where business_id = p_business and status = 'released'),
    'refunded', (select coalesce(sum(amount), 0) from public.room_payments where business_id = p_business and status = 'refunded'),
    'fees', (select coalesce(sum(-amount), 0) from public.business_entries where business_id = p_business and kind = 'commission' and reference like 'room_fee_%'),
    'fee_pct', public.setting_num('room_share_pct', 0),
    'release_hours', public.setting_num('room_release_hours', 48),
    'refund_hours', public.setting_num('room_refund_hours', 24),
    'next_class', (select min(s.scheduled_at) from public.room_sessions s join public.rooms r on r.id = s.room_id where r.business_id = p_business and s.status = 'scheduled' and s.scheduled_at > now()),
    'plan', public.business_plan_state(p_business)
  );
end;
$$;

revoke all on function public.room_members_sync() from public, anon, authenticated;
revoke all on function public.room_renew_due() from public, anon, authenticated;
revoke all on function public.room_session_reminders() from public, anon, authenticated;
revoke all on function public.rooms_sync_plan() from public, anon, authenticated;
revoke all on function public.generate_tutor_statements() from public, anon, authenticated;
revoke all on function public.tutor_statement_data(uuid, date) from public, anon, authenticated;
