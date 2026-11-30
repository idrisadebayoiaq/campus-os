-- Notification deep-link audit, audience isolation, preference/category alignment,
-- duplicate removal, anti-spam rate limiting, and missing notifications.

-- 1. Auto-coerce portal-only links to 'business' audience when callers forget set_config,
--    and backfill historical mis-audienced rows.
CREATE OR REPLACE FUNCTION public.notifications_set_audience()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  aud text := nullif(current_setting('campusos.app_audience', true), '');
begin
  if aud in ('student', 'business', 'all') then
    new.app_audience := aud;
  elsif coalesce(new.app_audience, 'student') = 'student'
    and new.link ~ '^/(dashboard|billing|payouts|plan|boosts|tenancies|requests|reviews|announcements|maintenance|support-desk|support/tickets|listings|classes/|school/|school$|admin/|admin$|applications/|setup/|apply/|team)' then
    new.app_audience := 'business';
  end if;
  if new.app_audience = 'business' and (new.title like 'New order%' or new.title like 'New delivery order%' or new.title like 'New viewing%') then
    new.priority := 'alert';
  end if;
  return new;
end;
$function$;

update public.notifications
   set app_audience = 'business'
 where app_audience = 'student'
   and link ~ '^/(dashboard|billing|payouts|plan|boosts|tenancies|requests|reviews|announcements|maintenance|support-desk|support/tickets|listings|classes/|school/|school$|admin/|admin$|applications/|setup/|apply/|team)';

-- 2. Expand notification_category_for to cover every student & portal route accurately.
CREATE OR REPLACE FUNCTION public.notification_category_for(p_link text, p_title text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when p_title like 'Campus announcement:%' then 'school'
    when p_link is null then 'general'
    when p_link ~ '^/sos(/|$)' then 'sos'
    when p_link ~ '^/streak(/|$)' then 'streak'
    when p_link ~ '^/celebrations(/|$)' then 'celebration'
    when p_link ~ '^/study/feed(/|$)' then 'study'
    when p_link ~ '^/inbox/requests(/|$)' then 'mentions'
    when p_link ~ '^/(inbox|calls|call)(/|$)' then 'chat'
    when p_link ~ '^/(billing|wallet|payment-security|orders|market-orders|listings/orders|listings/market-orders|payments|requests|receipt|apartment|my-room|tenancies|payouts|payout|earnings|premium|transactions)' then 'money'
    when p_link ~ '^/(study/(class|classes|exams|assignment|assignments|planner|timetable|announcements|notes|courses|cgpa)|school|roles|meetings|verify|announcements|classes|admin/lecturers|admin/schools)' then 'school'
    when p_link ~ '^/(study/groups|rooms|community|live)' then 'rooms'
    when p_link ~ '^/(post|feed|people|profile/|hashtag|roommates)' then 'mentions'
    else 'general'
  end
$function$;

-- 3. Align alert_switch_for with actual links (/study/announcements, /study/assignment/<id>, /streak).
CREATE OR REPLACE FUNCTION public.alert_switch_for(p_link text, p_title text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when p_link like '/sos/%' or p_link = '/sos' then 'sos_alerts'
    when p_title like 'Assignment graded%' or p_title like 'New assignment:%' or p_title like 'Assignment deadline%' then null
    when p_title in (
      'New room that fits you',
      'Price dropped on a room you saved',
      'A room you saved is available'
    ) then 'housing_alerts'
    when p_link like '/study/feed%' then 'study_tips'
    when p_link like '/study/groups%' then 'study_group_messages'
    when p_link like '/study/exams%' then 'examination_alerts'
    when p_link like '/study/assignment%' or p_link like '/study/planner%' then 'academic_reminders'
    when p_link like '/study/timetable%' or p_link like '/study/classes%' or p_link like '/study/class/%' then 'lecture_alerts'
    when p_link like '/study/announcements%' or (p_link = '/notifications' and p_title like 'Campus announcement:%') then 'campus_announcements'
    when p_link like '/streak%' then 'streak_reminders'
    else null
  end;
$function$;

-- 4. Fix mis-audienced and missing links.
CREATE OR REPLACE FUNCTION public.add_business_member(p_business uuid, p_email text, p_role text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_email text := lower(trim(p_email));
  v_user uuid;
  v_name text;
begin
  if not (
    public.is_staff()
    or exists (select 1 from public.business_profiles b where b.id = p_business and b.owner_user_id = auth.uid())
  ) then
    raise exception 'Only the owner can manage the team';
  end if;
  if p_role not in ('manager', 'staff') then
    raise exception 'Role must be manager or staff';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address';
  end if;

  select id into v_user from auth.users where lower(email) = v_email limit 1;
  select display_name into v_name from public.business_profiles where id = p_business;

  if v_user is not null then
    if exists (select 1 from public.business_profiles where id = p_business and owner_user_id = v_user) then
      raise exception 'That person already owns this business';
    end if;
    insert into public.business_members (business_id, user_id, role, invited_by)
    values (p_business, v_user, p_role, auth.uid())
    on conflict (business_id, user_id) do update set role = excluded.role;
    perform set_config('campusos.app_audience', 'business', true);
    perform public.notify_user(v_user, 'You joined a team', 'You can now help run ' || coalesce(v_name, 'a business') || ' as ' || p_role || '.', '/dashboard');
    perform set_config('campusos.app_audience', '', true);
    return 'added';
  end if;

  insert into public.business_member_invites (business_id, email, role, invited_by)
  values (p_business, v_email, p_role, auth.uid())
  on conflict (business_id, email) do update set role = excluded.role;
  return 'invited';
end;
$function$;

CREATE OR REPLACE FUNCTION public.accept_business_invites()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  inv record;
  v_name text;
begin
  for inv in
    select i.business_id, i.role, i.invited_by
      from public.business_member_invites i
     where i.email = lower(new.email)
  loop
    insert into public.business_members (business_id, user_id, role, invited_by)
    values (inv.business_id, new.id, inv.role, inv.invited_by)
    on conflict (business_id, user_id) do nothing;

    select display_name into v_name from public.business_profiles where id = inv.business_id;
    perform set_config('campusos.app_audience', 'business', true);
    perform public.notify_user(
      new.id,
      'You joined a team',
      'You can now help run ' || coalesce(v_name, 'a business') || ' as ' || inv.role || '.',
      '/dashboard'
    );
    perform set_config('campusos.app_audience', '', true);
  end loop;
  delete from public.business_member_invites where email = lower(new.email);
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.respond_group_join(p_request uuid, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  r public.group_join_requests;
  c public.conversations;
  total int;
  title text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into r from public.group_join_requests where id = p_request for update;
  if not found then raise exception 'Request not found'; end if;
  c := public._group_admin(r.conversation_id);
  if r.status <> 'pending' then raise exception 'This request was already handled'; end if;
  title := coalesce(nullif(trim(c.subject), ''), 'the group');

  if coalesce(p_approve, false) then
    if public.is_blocked_between(me, r.user_id) then raise exception 'You can''t approve this person'; end if;
    if not exists (select 1 from public.conversation_participants where conversation_id = r.conversation_id and user_id = r.user_id) then
      select count(*) into total from public.conversation_participants where conversation_id = r.conversation_id;
      if total >= 256 then raise exception 'This group is full'; end if;
      insert into public.conversation_participants (conversation_id, user_id, role, last_read_at)
      values (r.conversation_id, r.user_id, 'member', now());
      perform public._group_system_message(r.conversation_id, public._chat_display_name(r.user_id) || ' joined');
    end if;
    update public.group_join_requests
       set status = 'approved', decided_by = me, decided_at = now()
     where id = p_request;
    perform public.notify_user(r.user_id, 'Request approved', 'You can now chat in ' || title || '.', '/inbox/' || r.conversation_id);
  else
    update public.group_join_requests
       set status = 'declined', decided_by = me, decided_at = now()
     where id = p_request;
    perform public.notify_user(r.user_id, 'Request declined', 'Your request to join ' || title || ' wasn''t approved.', '/inbox/discover-groups');
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reply_to_review(p_review uuid, p_reply text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  biz uuid;
  who uuid;
begin
  select business_id, student_id into biz, who from public.business_reviews where id = p_review;
  if biz is null or not public.can_manage_business(biz) then
    raise exception 'Only the owner or a manager can reply to reviews';
  end if;
  update public.business_reviews
    set business_reply = nullif(trim(p_reply), ''),
        replied_at = case when nullif(trim(p_reply), '') is null then null else now() end,
        replied_by = auth.uid()
    where id = p_review;
  if nullif(trim(p_reply), '') is not null then
    perform public.notify_user(who, 'A business replied to your review', left(trim(p_reply), 120), '/explore/business/' || biz::text);
  end if;
end;
$function$;

-- 5. Deduplicate wallet top-up and identity verification review notifications.
CREATE OR REPLACE FUNCTION public.settle_payment(p_reference text, p_paid_kobo bigint, p_auth jsonb DEFAULT NULL::jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r public.payment_ledger;
begin
  select * into r from public.payment_ledger where reference = p_reference for update;
  if not found then
    return 'unknown';
  end if;
  if r.status in ('success', 'refunded') then
    return r.status;
  end if;
  if round(r.amount * 100) <> p_paid_kobo then
    update public.payment_ledger set status = 'amount_mismatch' where id = r.id;
    return 'amount_mismatch';
  end if;

  update public.payment_ledger
  set status = 'success', meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('settled_at', now())
  where id = r.id;

  if r.purpose = 'wallet_topup' then
    -- wallet_entries_topup_notify fires on wallet_apply('topup') and sends the canonical 'Wallet funded' notification.
    perform public.wallet_apply(
      r.user_id, (r.meta ->> 'credit')::numeric, 'topup', 'wallet_topup', 'payment', r.id,
      'topup_' || r.reference, 'Card top-up'
    );
    perform public._remember_wallet_card(r.user_id, p_auth);
  elsif r.food_order_id is not null then
    update public.food_orders set payment_status = 'paid', paid_at = now()
    where id = r.food_order_id and payment_status <> 'paid';
  elsif r.purpose = 'boost' and r.meta ->> 'boost_id' is not null then
    perform public.activate_boost((r.meta ->> 'boost_id')::uuid, r.reference);
  elsif r.purpose = 'subscription' and r.meta ->> 'business_id' is not null then
    perform public.activate_business_plan((r.meta ->> 'business_id')::uuid, r.reference);
    perform public._save_plan_card(r.user_id, (r.meta ->> 'business_id')::uuid, p_auth);
  elsif r.purpose = 'subscription' and r.meta ->> 'student' = 'true' then
    perform public.activate_student_premium(r.user_id, r.reference);
    perform public._save_plan_card(r.user_id, null, p_auth);
  end if;
  return 'success';
end;
$function$;

CREATE OR REPLACE FUNCTION public.apply_identity_review(p_request text, p_status text, p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  u uuid;
  k text;
  lbl text;
begin
  if p_status not in ('approved', 'declined', 'review') then return 'ignored'; end if;

  select user_id, kind into u, k
    from public.identity_checks
   where request_id = p_request
   order by created_at desc
   limit 1;
  if u is null then return 'unknown'; end if;

  update public.identity_checks
     set status = p_status, reason = coalesce(p_reason, reason)
   where request_id = p_request;

  lbl := case when k = 'nin' then 'NIN' else 'ID document' end;

  if p_status = 'approved' then
    update public.student_verifications
       set status = 'approved', reviewed_at = now(),
           review_note = 'ID Analyzer ' || lbl || ' check approved after review'
     where user_id = u and method = 'integration' and status = 'pending' and review_note like 'ID Analyzer%';
    if not found then
      insert into public.student_verifications (user_id, method, status, review_note, reviewed_at)
      values (u, 'integration', 'approved', 'ID Analyzer ' || lbl || ' check approved after review', now());
      perform public.notify_user(u, 'You''re verified', 'Your ' || lbl || ' check passed after review.', '/verify');
    end if;
    update public.student_profiles set verification_level = 'verified', updated_at = now() where user_id = u;
    update public.student_enrollments set verification_status = 'verified', verified_at = now()
     where user_id = u and is_primary;
  elsif p_status = 'declined' then
    update public.student_verifications
       set status = 'rejected', reviewed_at = now(),
           review_note = 'ID Analyzer ' || lbl || ' check declined: ' || coalesce(p_reason, '')
     where user_id = u and method = 'integration' and status = 'pending' and review_note like 'ID Analyzer%';
    if not found then
      perform public.notify_user(u, 'ID check didn''t pass', coalesce(p_reason, 'Try again with clearer photos.'), '/verify');
    end if;
  end if;

  return p_status;
end;
$function$;

-- 6. Support notifications: attachment replies, assigned-agent follow-ups, reopened/claimed status updates, and ratings.
CREATE OR REPLACE FUNCTION public.notify_support_reply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t public.support_tickets;
  snippet text;
begin
  if new.sender_id is null or new.message_type = 'system' then
    return new;
  end if;
  select * into t from public.support_tickets where conversation_id = new.conversation_id;
  if t.id is null or t.requester_id = new.sender_id then
    return new;
  end if;
  snippet := coalesce(nullif(trim(left(coalesce(new.body, ''), 140)), ''), 'Sent an attachment');
  if t.audience = 'student' then
    insert into public.notifications (user_id, title, body, link, app_audience, category, group_key)
    values (
      t.requester_id,
      'CampusOS Support replied · #' || t.number,
      snippet,
      '/inbox/' || t.conversation_id,
      'student',
      'chat',
      'support_ticket_' || t.id
    );
  else
    insert into public.notifications (user_id, title, body, link, app_audience, category, group_key)
    values (
      t.requester_id,
      'CampusOS Support replied · #' || t.number,
      snippet,
      '/support/tickets/' || t.id,
      'business',
      'general',
      'support_ticket_' || t.id
    );
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.support_message_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t public.support_tickets;
  snippet text;
begin
  if new.sender_id is null or new.message_type = 'system' then
    return new;
  end if;
  select * into t from public.support_tickets where conversation_id = new.conversation_id;
  if t.id is null then
    return new;
  end if;

  if new.sender_id = t.requester_id then
    update public.support_tickets
    set status = 'open', last_message_at = new.created_at
    where id = t.id;
    if t.assigned_to is not null
       and t.assigned_to <> new.sender_id
       and (t.status <> 'open' or new.created_at > t.created_at + interval '2 seconds')
       and not exists (
         select 1 from public.notifications n
          where n.user_id = t.assigned_to
            and n.group_key = 'support_reply_' || t.id
            and not n.is_read
            and n.created_at > now() - interval '2 minutes'
       ) then
      snippet := coalesce(nullif(trim(left(coalesce(new.body, ''), 140)), ''), 'Sent an attachment');
      insert into public.notifications (user_id, title, body, link, app_audience, category, group_key)
      values (
        t.assigned_to,
        'Reply on ticket #' || t.number,
        snippet,
        '/support-desk/' || t.id,
        'business',
        'general',
        'support_reply_' || t.id
      );
    end if;
  elsif public.user_is_support_agent(new.sender_id) then
    update public.support_tickets
    set status = case when status = 'resolved' then status else 'waiting' end,
        first_response_at = coalesce(first_response_at, new.created_at),
        assigned_to = coalesce(assigned_to, new.sender_id),
        last_message_at = new.created_at
    where id = t.id;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.support_ticket_after_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  req_link text := case when new.audience = 'student' then '/inbox/' || new.conversation_id else '/support/tickets/' || new.id end;
  req_aud text := case when new.audience = 'student' then 'student' else 'business' end;
begin
  if new.status = 'resolved' and old.status <> 'resolved' then
    insert into public.messages (conversation_id, sender_id, message_type, body)
    values (
      new.conversation_id, null, 'system',
      'Ticket #' || new.number || ' was marked as resolved. Reply here if you still need help.'
    );
    insert into public.notifications (user_id, title, body, link, app_audience, category, group_key)
    values (
      new.requester_id,
      'Ticket #' || new.number || ' resolved',
      case when new.audience = 'student' then 'Tap to view and rate this support chat.' else 'Tell us how we did — rate the chat in Help & support.' end,
      req_link,
      req_aud,
      case when new.audience = 'student' then 'chat' else 'general' end,
      'support_ticket_' || new.id
    );
  elsif old.status = 'resolved' and new.status <> 'resolved' and auth.uid() is distinct from new.requester_id then
    insert into public.notifications (user_id, title, body, link, app_audience, category, group_key)
    values (
      new.requester_id,
      'Ticket #' || new.number || ' reopened',
      'Support reopened your request.',
      req_link,
      req_aud,
      case when new.audience = 'student' then 'chat' else 'general' end,
      'support_ticket_' || new.id
    );
  end if;

  if new.assigned_to is not null and new.assigned_to is distinct from old.assigned_to then
    if new.assigned_to is distinct from auth.uid() then
      insert into public.notifications (user_id, title, body, link, app_audience, category, group_key)
      values (
        new.assigned_to,
        'Ticket #' || new.number || ' assigned to you',
        new.subject,
        '/support-desk/' || new.id,
        'business',
        'general',
        'support_ticket_' || new.id
      );
    end if;
    if old.assigned_to is null
       and new.assigned_to is distinct from new.requester_id
       and new.first_response_at is null
       and new.status = 'open' then
      insert into public.notifications (user_id, title, body, link, app_audience, category, group_key)
      values (
        new.requester_id,
        'Support agent joined #' || new.number,
        'Someone from CampusOS Support is reviewing your request.',
        req_link,
        req_aud,
        case when new.audience = 'student' then 'chat' else 'general' end,
        'support_ticket_' || new.id
      );
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rate_support_ticket(p_ticket uuid, p_rating integer, p_comment text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t public.support_tickets;
begin
  if p_rating not between 1 and 5 then
    raise exception 'Rating must be between 1 and 5';
  end if;
  update public.support_tickets
  set rating = p_rating, rating_comment = nullif(trim(p_comment), '')
  where id = p_ticket and requester_id = auth.uid() and status = 'resolved'
  returning * into t;
  if not found then
    raise exception 'You can rate your own resolved tickets only';
  end if;
  if t.assigned_to is not null and t.assigned_to <> auth.uid() then
    insert into public.notifications (user_id, title, body, link, app_audience, category, group_key)
    values (
      t.assigned_to,
      'Ticket #' || t.number || ' rated ' || p_rating || '/5',
      coalesce(nullif(trim(p_comment), ''), t.subject),
      '/support-desk/' || t.id,
      'business',
      'general',
      'support_rating_' || t.id
    );
  end if;
end;
$function$;

-- 7. Social anti-spam guards + thread root reply notifications.
CREATE OR REPLACE FUNCTION public.follows_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a uuid := case when tg_op = 'DELETE' then old.follower_id else new.follower_id end;
  b uuid := case when tg_op = 'DELETE' then old.followee_id else new.followee_id end;
  who text;
begin
  update public.social_profiles set following_count = (select count(*) from public.follows where follower_id = a) where user_id = a;
  update public.social_profiles set followers_count = (select count(*) from public.follows where followee_id = b) where user_id = b;
  if tg_op = 'INSERT' then
    if not exists (
      select 1 from public.notifications n
       where n.user_id = b
         and n.actor_id = a
         and n.group_key = 'follow_' || b
         and n.created_at > now() - interval '6 hours'
    ) then
      select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = a;
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
      values (b, who || ' followed you', '', '/people/' || a, 'mentions', a, 'follow_' || b);
    end if;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.connect_user(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  who text;
  c public.connections;
begin
  if me is null or p_user = me then return; end if;
  if public.is_blocked_between(me, p_user) or public.user_space(me) <> public.user_space(p_user) then raise exception 'You cannot connect with this person'; end if;
  select * into c from public.connections where user_a = least(me, p_user) and user_b = greatest(me, p_user);
  if found and c.status = 'pending' and c.requested_by <> me then
    update public.connections set status = 'accepted', responded_at = now() where user_a = c.user_a and user_b = c.user_b;
    return;
  end if;
  if found and c.status = 'accepted' then return; end if;
  insert into public.connections (user_a, user_b, requested_by) values (least(me, p_user), greatest(me, p_user), me)
  on conflict (user_a, user_b) do update set status = 'pending', requested_by = me, responded_at = null;
  if not exists (
    select 1 from public.notifications n
     where n.user_id = p_user
       and n.actor_id = me
       and n.link = '/people/' || me
       and n.title like '%wants to connect'
       and n.created_at > now() - interval '6 hours'
  ) then
    select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = me;
    insert into public.notifications (user_id, title, body, link, category, actor_id)
    values (p_user, who || ' wants to connect', '', '/people/' || me, 'mentions', me);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.post_likes_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_post uuid := case when tg_op = 'DELETE' then old.post_id else new.post_id end;
  c integer;
  a uuid;
  who text;
  v_title text;
begin
  update public.posts set like_count = (select count(*) from public.post_likes where post_id = v_post) where id = v_post returning like_count, author_id into c, a;
  if tg_op = 'INSERT' and a is not null and a <> new.user_id and c in (1, 5, 10, 25, 50, 100, 250, 500, 1000) then
    select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = new.user_id;
    v_title := case when c = 1 then who || ' liked your post' else c || ' people liked your post' end;
    if not exists (
      select 1 from public.notifications n
       where n.user_id = a
         and n.group_key = 'post_like_' || v_post
         and (n.title = v_title or (c = 1 and n.created_at > now() - interval '6 hours'))
    ) then
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
      values (a, v_title, coalesce((select left(body, 80) from public.posts where id = v_post), ''), '/post/' || v_post, 'mentions', new.user_id, 'post_like_' || v_post);
    end if;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.post_create(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  v_kind text := coalesce(p ->> 'kind', 'post');
  v_text text := trim(coalesce(p ->> 'body', ''));
  v_parent uuid := nullif(p ->> 'parent_id', '')::uuid;
  v_quote uuid := nullif(p ->> 'quote_of', '')::uuid;
  v_repost uuid := nullif(p ->> 'repost_of', '')::uuid;
  v_audience text := coalesce(p ->> 'audience', 'public');
  v_policy text := coalesce(p ->> 'reply_policy', 'everyone');
  v_media jsonb := coalesce(p -> 'media', '[]'::jsonb);
  v_official boolean := coalesce((p ->> 'official')::boolean, false);
  v_official_inst uuid := nullif(p ->> 'official_institution_id', '')::uuid;
  v_inst uuid := public.user_institution(auth.uid());
  v_space text := public.user_space(auth.uid());
  v_status text := 'live';
  v_tags text[];
  v_mentions uuid[];
  v_why text;
  tgt public.posts;
  root_author uuid;
  new_id uuid := gen_random_uuid();
  recent integer;
  m jsonb;
  pos integer := 0;
  w record;
  settings public.school_social_settings;
  has_settings boolean := false;
  who text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not public.setting_bool('social_enabled', true) then raise exception 'Posting is paused right now'; end if;
  if v_kind not in ('post', 'reply', 'quote', 'repost') then raise exception 'Invalid post'; end if;
  perform public.ensure_social_profile(me);
  if exists (select 1 from public.user_restrictions r where r.user_id = me and r.kind = 'no_post' and r.until > now()) then
    raise exception 'Your posting is restricted for now. Check your notifications.';
  end if;
  if public.setting_bool('social_require_verified', false) and not exists (
       select 1 from public.student_profiles s where s.user_id = me and coalesce(s.verification_level, 'unverified') <> 'unverified')
     and not public.is_staff() and not v_official then
    raise exception 'Verify your student account to post';
  end if;
  if v_official and v_official_inst is null and not public.is_staff() then
    select s.institution_id into v_official_inst from public.school_authority_profiles s
     where s.user_id = me order by s.is_primary desc nulls last, s.created_at limit 1;
  end if;
  if v_inst is not null then
    select * into settings from public.school_social_settings where institution_id = v_inst;
    has_settings := found;
    if found and not settings.posting_enabled and not v_official then raise exception 'Posting is turned off for your school'; end if;
  end if;
  if v_official then
    if not (public.is_staff() or (v_official_inst is not null and public.is_school_admin_for(v_official_inst))) then
      raise exception 'Only CampusOS staff and school authorities can post as official';
    end if;
    v_space := 'main';
  else
    v_official_inst := null;
  end if;
  if char_length(v_text) > 500 then raise exception 'Posts are up to 500 characters'; end if;
  if v_kind <> 'repost' and v_text = '' and jsonb_array_length(v_media) = 0 then raise exception 'Write something or add a photo'; end if;
  if jsonb_array_length(v_media) > 4 then raise exception 'Up to 4 photos or 1 video'; end if;
  if v_audience not in ('public', 'school', 'followers') then v_audience := 'public'; end if;
  if v_audience = 'school' and v_inst is null then v_audience := 'public'; end if;
  if v_space = 'prep' then v_audience := 'public'; end if;
  if v_policy not in ('everyone', 'followers', 'connections', 'mentioned', 'nobody') then v_policy := 'everyone'; end if;

  -- Rate limits
  select count(*) into recent from public.posts where author_id = me and created_at > now() - interval '1 hour'
     and ((v_kind = 'reply' and kind = 'reply') or (v_kind <> 'reply' and kind <> 'reply'));
  if recent >= (case when v_kind = 'reply' then public.setting_num('social_replies_per_hour', 60) else public.setting_num('social_posts_per_hour', 20) end) then
    raise exception 'You are posting too fast. Try again in a bit.';
  end if;
  select count(*) into recent from public.posts where author_id = me and created_at > now() - interval '1 day';
  if recent >= public.setting_num('social_posts_per_day', 150) then raise exception 'Daily posting limit reached'; end if;

  -- Targets
  if v_kind = 'reply' then
    select * into tgt from public.posts where id = v_parent;
    if not found or not public.post_visible(tgt, me) or tgt.status <> 'live' then raise exception 'That post is not available'; end if;
    if tgt.kind = 'repost' then raise exception 'Reply to the original post'; end if;
    v_why := public._reply_block_reason(tgt, me);
    if v_why is not null then raise exception '%', v_why; end if;
    v_policy := 'everyone';
  elsif v_kind in ('quote', 'repost') then
    select * into tgt from public.posts where id = coalesce(v_quote, v_repost);
    if not found or not public.post_visible(tgt, me) or tgt.status <> 'live' then raise exception 'That post is not available'; end if;
    if tgt.kind = 'repost' then raise exception 'Share the original post'; end if;
    if tgt.audience <> 'public' and not tgt.is_official then raise exception 'This post cannot be shared'; end if;
    if public.is_blocked_between(tgt.author_id, me) then raise exception 'You cannot share this post'; end if;
    if v_kind = 'repost' then
      v_text := '';
      v_media := '[]'::jsonb;
      if exists (select 1 from public.posts r where r.author_id = me and r.repost_of = tgt.id and r.deleted_at is null) then
        raise exception 'You already reposted this';
      end if;
    end if;
  end if;

  -- Words
  for w in select * from public.banned_words loop
    if lower(v_text) like '%' || w.word || '%' then
      if w.action = 'block' then raise exception 'This post breaks our rules'; end if;
      v_status := 'pending';
    end if;
  end loop;
  if v_inst is not null and has_settings and settings.require_approval and not v_official and v_kind <> 'repost' then v_status := 'pending'; end if;

  -- Hashtags and mentions
  v_tags := coalesce(array(select distinct lower(r.m[1]) from regexp_matches(v_text, '#([A-Za-z0-9_]{2,30})', 'g') as r(m) limit 10), '{}');
  v_mentions := coalesce(array(select s.user_id from public.social_profiles s
    where s.handle in (select lower(r.m[1]) from regexp_matches(v_text, '@([A-Za-z0-9_]{3,24})', 'g') as r(m)) limit 10), '{}');

  insert into public.posts (id, author_id, kind, body, parent_id, root_id, quote_of, repost_of, audience, reply_policy, space, institution_id,
                            is_official, official_institution_id, status, mentions, hashtags)
  values (new_id, me, v_kind, v_text, v_parent, case when v_kind = 'reply' then coalesce(tgt.root_id, tgt.id) end,
          case when v_kind = 'quote' then v_quote end, case when v_kind = 'repost' then v_repost end,
          v_audience, v_policy, v_space, v_inst, v_official, v_official_inst, v_status, v_mentions, v_tags);

  for m in select value from jsonb_array_elements(v_media) loop
    if (m ->> 'path') not like me::text || '/%' then raise exception 'Bad media path'; end if;
    insert into public.post_media (post_id, kind, path, width, height, duration_ms, position)
    values (new_id, case when m ->> 'kind' = 'video' then 'video' else 'image' end, m ->> 'path',
            nullif(m ->> 'width', '')::int, nullif(m ->> 'height', '')::int, nullif(m ->> 'duration_ms', '')::int, pos);
    pos := pos + 1;
  end loop;

  select coalesce(nullif(trim(preferred_name), ''), nullif(trim(first_name), ''), 'Someone') into who from public.profiles where id = me;
  if v_status = 'live' then
    if v_kind = 'reply' then
      if tgt.author_id <> me then
        insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
        values (tgt.author_id, who || ' replied to your post', left(v_text, 100), '/post/' || new_id, 'mentions', me, 'post_reply_' || tgt.id);
      end if;
      if tgt.root_id is not null and tgt.root_id <> tgt.id then
        select author_id into root_author from public.posts where id = tgt.root_id and status = 'live';
        if root_author is not null
           and root_author <> me
           and root_author <> tgt.author_id
           and not (root_author = any(v_mentions))
           and not public.is_blocked_between(root_author, me)
           and not exists (
             select 1 from public.notifications n
              where n.user_id = root_author
                and n.group_key = 'post_reply_' || tgt.root_id
                and n.created_at > now() - interval '15 minutes'
           ) then
          insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
          values (root_author, who || ' replied in your thread', left(v_text, 100), '/post/' || new_id, 'mentions', me, 'post_reply_' || tgt.root_id);
        end if;
      end if;
    elsif v_kind in ('quote', 'repost') and tgt.author_id <> me then
      insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
      values (tgt.author_id, who || case when v_kind = 'repost' then ' reposted your post' else ' quoted your post' end, left(v_text, 100),
              '/post/' || case when v_kind = 'repost' then tgt.id else new_id end, 'mentions', me, 'post_share_' || tgt.id);
    end if;
    insert into public.notifications (user_id, title, body, link, category, actor_id, group_key)
    select u, who || ' mentioned you', left(v_text, 100), '/post/' || new_id, 'mentions', me, 'mention_' || new_id
      from unnest(v_mentions) u where u <> me and not public.is_blocked_between(u, me);
  end if;
  return public._post_json(new_id, me);
end;
$function$;

-- 8. Study reminders: point pushed class assignments directly to /study/assignment/<id>,
--    cover un-synced class_assignments, and link live class reminders to /study/class/<id>.
CREATE OR REPLACE FUNCTION public.send_study_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  n integer := 0;
  lagos_now timestamp := now() at time zone 'Africa/Lagos';
  hm text;
  task_link text;
begin
  -- Assignments & tasks: a day before and two hours before.
  for r in
    select id, user_id, title, course_code, due_at, assignment_id from public.academic_tasks
    where not coalesce(is_done, false) and due_at > now() and due_at <= now() + interval '24 hours'
  loop
    hm := to_char(r.due_at at time zone 'Africa/Lagos', 'FMHH12:MI AM');
    task_link := case when r.assignment_id is not null then '/study/assignment/' || r.assignment_id else '/study/assignments' end;
    if r.due_at <= now() + interval '2 hours' then
      if public.remind_once('task_2h', r.id, r.user_id, 'academic_reminders',
           'Due soon: ' || r.title, coalesce(r.course_code || ' · ', '') || 'Due at ' || hm, task_link) then n := n + 1; end if;
    else
      if public.remind_once('task_24h', r.id, r.user_id, 'academic_reminders',
           'Due tomorrow: ' || r.title, coalesce(r.course_code || ' · ', '') || 'Due at ' || hm, task_link) then n := n + 1; end if;
    end if;
  end loop;

  -- Class assignments not yet linked to an academic_tasks row for an active unsubmitted student.
  for r in
    select a.id, a.title, a.due_at, o.course_code, e.student_user_id
    from public.class_assignments a
    join public.class_offerings o on o.id = a.class_id
    join public.class_enrollments e on e.class_id = a.class_id and coalesce(e.status, 'active') = 'active'
    where a.due_at is not null
      and a.due_at > now()
      and a.due_at <= now() + interval '24 hours'
      and not exists (
        select 1 from public.class_assignment_submissions s
         where s.assignment_id = a.id and s.student_user_id = e.student_user_id
      )
      and not exists (
        select 1 from public.academic_tasks t
         where t.user_id = e.student_user_id and t.assignment_id = a.id
      )
  loop
    hm := to_char(r.due_at at time zone 'Africa/Lagos', 'FMHH12:MI AM');
    if r.due_at <= now() + interval '2 hours' then
      if public.remind_once('ca_2h', r.id, r.student_user_id, 'academic_reminders',
           'Due soon: ' || r.title, coalesce(r.course_code || ' · ', '') || 'Due at ' || hm, '/study/assignment/' || r.id) then n := n + 1; end if;
    else
      if public.remind_once('ca_24h', r.id, r.student_user_id, 'academic_reminders',
           'Due tomorrow: ' || r.title, coalesce(r.course_code || ' · ', '') || 'Due at ' || hm, '/study/assignment/' || r.id) then n := n + 1; end if;
    end if;
  end loop;

  -- Exams: a day before and two hours before.
  for r in
    select id, user_id, title, course_code, venue, starts_at from public.exam_entries
    where starts_at > now() and starts_at <= now() + interval '24 hours'
  loop
    hm := to_char(r.starts_at at time zone 'Africa/Lagos', 'FMHH12:MI AM');
    if public.remind_once(case when r.starts_at <= now() + interval '2 hours' then 'exam_2h' else 'exam_24h' end,
         r.id, r.user_id, 'examination_alerts',
         case when r.starts_at <= now() + interval '2 hours' then 'Exam soon: ' else 'Exam tomorrow: ' end || coalesce(r.course_code, r.title),
         hm || coalesce(' · ' || r.venue, ''), '/study/exams') then n := n + 1; end if;
  end loop;

  -- Timetable classes starting in the next 15 minutes (Lagos time).
  for r in
    select id, user_id, course_code, course_title, venue, start_time from public.timetable_entries
    where day_of_week = extract(dow from lagos_now)::int
      and start_time ~ '^\d{1,2}:\d{2}'
      and (date_trunc('day', lagos_now) + start_time::time) > lagos_now
      and (date_trunc('day', lagos_now) + start_time::time) <= lagos_now + interval '15 minutes'
  loop
    if public.remind_once('class_15m', r.id, r.user_id, 'lecture_alerts',
         coalesce(r.course_code, r.course_title, 'Class') || ' in 15 min',
         coalesce(r.venue, 'Check your timetable'), '/study/timetable') then n := n + 1; end if;
  end loop;

  -- Live classes starting in the next 15 minutes, for every enrolled student.
  for r in
    select s.id, s.class_id, s.title, s.scheduled_at, e.student_user_id, o.course_code
    from public.class_live_sessions s
    join public.class_offerings o on o.id = s.class_id
    join public.class_enrollments e on e.class_id = s.class_id and coalesce(e.status, 'active') = 'active'
    where s.status = 'scheduled' and s.scheduled_at > now() and s.scheduled_at <= now() + interval '15 minutes'
  loop
    if public.remind_once('live_15m', r.id, r.student_user_id, 'lecture_alerts',
         'Live class in 15 min', coalesce(r.course_code || ' · ', '') || r.title, '/study/class/' || r.class_id) then n := n + 1; end if;
  end loop;

  return n;
end;
$function$;

-- 9. Past questions uploaded -> notify enrolled students.
CREATE OR REPLACE FUNCTION public.trg_class_past_question_posted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    perform public._push(
      r.student_user_id,
      'Past question: ' || new.title,
      coalesce(code, '') || coalesce(' · ' || nullif(trim(new.year), ''), ''),
      '/study/class/' || new.class_id,
      'school'
    );
  end loop;
  return new;
end;
$function$;

DROP TRIGGER IF EXISTS class_past_questions_notify ON public.class_past_questions;
CREATE TRIGGER class_past_questions_notify
  AFTER INSERT ON public.class_past_questions
  FOR EACH ROW EXECUTE FUNCTION public.trg_class_past_question_posted();

-- 10. Inspection updates: notify even if rescheduled multiple times (preferred_at changed while status stays 'rescheduled').
CREATE OR REPLACE FUNCTION public.notify_inspection_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  unit_title text;
  who text;
begin
  if new.status is not distinct from old.status
     and new.preferred_at is not distinct from old.preferred_at then
    return new;
  end if;
  select u.title into unit_title from public.property_units u where u.id = new.unit_id;

  if auth.uid() is not null and auth.uid() = new.student_id then
    select coalesce(nullif(trim(p.preferred_name), ''), nullif(trim(p.first_name), ''), 'A student') into who
      from public.profiles p where p.id = new.student_id;
    perform public.notify_business_team(
      public.business_of_unit(new.unit_id),
      case new.status::text
        when 'cancelled' then 'Viewing cancelled'
        when 'accepted' then 'New viewing time accepted'
        else 'Viewing update'
      end,
      coalesce(who, 'A student') ||
        case new.status::text
          when 'cancelled' then ' cancelled their viewing of '
          when 'accepted' then ' is coming at the new time for '
          else ' updated their viewing of '
        end ||
        coalesce(unit_title, 'your room') ||
        coalesce(' · ' || to_char(new.preferred_at at time zone 'Africa/Lagos', 'Dy DD Mon, HH12:MI AM'), ''),
      '/listings/inspections'
    );
    return new;
  end if;

  perform public.notify_user(
    new.student_id,
    case new.status::text
      when 'accepted' then 'Viewing accepted'
      when 'declined' then 'Viewing declined'
      when 'rescheduled' then 'Viewing rescheduled'
      when 'completed' then 'Viewing completed'
      when 'cancelled' then 'Viewing cancelled'
      when 'no_show' then 'Viewing missed'
      else 'Viewing update'
    end,
    coalesce(unit_title, 'Your room') ||
      case
        when new.status::text = 'completed' then ' · the agent can now send you an offer'
        when new.status::text = 'rescheduled' then ' · open My viewings to accept the new time'
        else ''
      end ||
      coalesce(' · ' || nullif(trim(new.provider_note), ''), ''),
    '/viewings'
  );
  return new;
end;
$function$;

DROP TRIGGER IF EXISTS inspection_requests_notify ON public.inspection_requests;
CREATE TRIGGER inspection_requests_notify
  AFTER UPDATE OF status, preferred_at ON public.inspection_requests
  FOR EACH ROW EXECUTE FUNCTION public.notify_inspection_status();

-- 11. Room quiz closed -> notify participants that results are available.
CREATE OR REPLACE FUNCTION public.quizzes_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  q public.room_quizzes;
  n integer := 0;
begin
  for q in select * from public.room_quizzes where status = 'scheduled' and open_at <= now() for update skip locked loop
    update public.room_quizzes set status = 'live' where id = q.id;
    perform public._room_notify_members(q.room_id, 'Quiz is open', q.title || ' · ' || q.duration_min || ' minutes', '/rooms/' || q.room_id, true);
    n := n + 1;
  end loop;
  update public.room_quiz_attempts a set status = 'submitted', submitted_at = a.deadline_at,
    score = (public._quiz_mark(a.quiz_id, a.answers) ->> 'score')::numeric, max_score = (public._quiz_mark(a.quiz_id, a.answers) ->> 'max')::numeric
   where a.status = 'in_progress' and a.deadline_at + interval '30 seconds' < now();

  for q in
    with closed as (
      update public.room_quizzes
         set status = 'closed', updated_at = now()
       where status = 'live' and close_at is not null and close_at <= now()
      returning *
    )
    select * from closed
  loop
    insert into public.notifications (user_id, title, body, link, category, group_key)
    select distinct a.user_id, 'Quiz results are out', q.title, '/rooms/quiz/' || q.id, 'rooms', 'quiz_closed_' || q.id
      from public.room_quiz_attempts a
     where a.quiz_id = q.id and a.status = 'submitted';
  end loop;
  return n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_quiz_status(p_quiz uuid, p_status text)
 RETURNS room_quizzes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  q public.room_quizzes;
  r public.rooms;
begin
  select * into q from public.room_quizzes where id = p_quiz for update;
  if not found or not public.can_manage_room(q.room_id) then raise exception 'Not allowed'; end if;
  if p_status not in ('draft', 'scheduled', 'live', 'closed') then raise exception 'Invalid status'; end if;
  if p_status = 'scheduled' and (q.open_at is null or q.open_at <= now()) then raise exception 'Pick a start time in the future'; end if;
  if p_status = 'draft' and exists (select 1 from public.room_quiz_attempts a where a.quiz_id = p_quiz) then raise exception 'This quiz has attempts'; end if;
  update public.room_quizzes set status = p_status, updated_at = now(),
    open_at = case when p_status = 'live' and (open_at is null or open_at > now()) then now() else open_at end
   where id = p_quiz returning * into q;
  select * into r from public.rooms where id = q.room_id;
  if p_status = 'live' then
    perform public._room_notify_members(q.room_id, 'Quiz is open', q.title || ' · ' || q.duration_min || ' minutes · ' || r.title, '/rooms/' || q.room_id, true);
  elsif p_status = 'closed' then
    update public.room_quiz_attempts set status = 'submitted', submitted_at = now(),
      score = (public._quiz_mark(q.id, answers) ->> 'score')::numeric, max_score = (public._quiz_mark(q.id, answers) ->> 'max')::numeric
     where quiz_id = q.id and status = 'in_progress';
    insert into public.notifications (user_id, title, body, link, category, group_key)
    select distinct a.user_id, 'Quiz results are out', q.title || ' · ' || r.title, '/rooms/quiz/' || q.id, 'rooms', 'quiz_closed_' || q.id
      from public.room_quiz_attempts a
     where a.quiz_id = q.id and a.status = 'submitted';
  end if;
  return q;
end;
$function$;

-- 12. Role removals & admin role grants.
CREATE OR REPLACE FUNCTION public.remove_class_rep(p_class uuid, p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cls public.class_offerings%rowtype;
begin
  select * into cls from public.class_offerings where id = p_class;
  if not found then raise exception 'Class not found'; end if;
  if not (public.can_manage_class(p_class) or public.is_school_admin_for(cls.institution_id) or p_user = auth.uid()) then
    raise exception 'Not allowed';
  end if;
  update public.class_staff set status = 'ended'
   where class_id = p_class and user_id = p_user and role in ('class_rep', 'assistant_rep') and status in ('invited', 'active');
  if found and p_user is distinct from auth.uid() then
    perform public._push(
      p_user,
      'Class rep role ended',
      coalesce(cls.course_code || ' · ', '') || coalesce(cls.title, 'Class'),
      '/roles',
      'school'
    );
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.end_office(p_office uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o public.student_offices%rowtype;
begin
  select * into o from public.student_offices where id = p_office;
  if not found then raise exception 'Office not found'; end if;
  if not (o.user_id = auth.uid() or public.is_school_admin_for(o.institution_id)) then
    raise exception 'Not allowed';
  end if;
  update public.student_offices set status = 'ended', ended_at = now() where id = p_office and status in ('invited', 'active');
  if found and o.user_id is distinct from auth.uid() then
    perform public._push(
      o.user_id,
      'Student office ended',
      coalesce(o.title, 'Your office appointment has ended.'),
      '/roles',
      'school'
    );
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_user_role(target uuid, new_role app_role, grant_role boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  inserted_role app_role;
  v_link text;
  v_aud text;
begin
  if not (public.has_role('admin') or public.is_dashboard_session()) then
    raise exception 'only admins can change roles';
  end if;
  if new_role = 'student' and not grant_role then
    raise exception 'cannot remove the student role';
  end if;
  if grant_role then
    insert into public.user_roles (user_id, role) values (target, new_role)
    on conflict (user_id, role) do nothing
    returning role into inserted_role;
  else
    if new_role = 'admin' and target = auth.uid() then
      raise exception 'you cannot remove your own admin role';
    end if;
    delete from public.user_roles where user_id = target and role = new_role;
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (auth.uid(), case when grant_role then 'role_granted' else 'role_revoked' end,
          'user', target, jsonb_build_object('role', new_role));

  if grant_role and inserted_role is not null and target is distinct from auth.uid() then
    v_aud := case when new_role = 'student' then 'student' else 'business' end;
    v_link := case new_role::text
      when 'support' then '/support-desk'
      when 'school_admin' then '/school'
      when 'admin' then '/admin'
      when 'moderator' then '/admin'
      when 'student' then '/roles'
      else '/dashboard'
    end;
    insert into public.notifications (user_id, title, body, link, app_audience, category)
    values (
      target,
      'New role granted',
      'You now have the ' || replace(new_role::text, '_', ' ') || ' role on CampusOS.',
      v_link,
      v_aud,
      case when v_aud = 'student' then 'school' else 'general' end
    );
  end if;
end;
$function$;

-- Tight ACL on new trigger function (all other functions retain existing restricted grants).
revoke all on function public.trg_class_past_question_posted() from public, anon;
