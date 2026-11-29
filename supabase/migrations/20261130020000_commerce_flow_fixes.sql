-- Commerce flow fixes:
-- 1. Let business team members (managers & staff) read verified student badges.
-- 2. Deduplicate business chats, link enquiries cleanly, and keep all team members synced as participants.
-- 3. Preview food promo codes safely before checkout.
-- 4. Fix rent currency/validation, periods, housing alert matching, listing expiry sweep, and insights metrics.

create or replace function public.verified_student_ids(p_ids uuid[])
returns setof uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
  select distinct v.user_id
  from public.student_verifications v
  where v.user_id = any (p_ids)
    and v.status = 'approved'
    and (
      public.is_staff()
      or exists (select 1 from public.business_profiles b where b.owner_user_id = auth.uid())
      or exists (select 1 from public.business_members m where m.user_id = auth.uid())
    );
$function$;

create or replace function public.start_business_chat(
  p_business uuid,
  p_kind text default 'order',
  p_subject text default null,
  p_message text default null,
  p_unit uuid default null,
  p_listing uuid default null,
  p_food_order uuid default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  biz public.business_profiles;
  conv_id uuid;
  enq_id uuid;
  enq_status text;
  subj text;
  msg text := nullif(left(trim(coalesce(p_message, '')), 2000), '');
  kind text := coalesce(nullif(trim(p_kind), ''), 'order');
  is_new_enquiry boolean := false;
begin
  if me is null then
    raise exception 'Sign in first';
  end if;
  if kind not in ('listing', 'order') then
    raise exception 'Invalid chat kind';
  end if;

  select * into biz from public.business_profiles where id = p_business and is_active;
  if not found then
    raise exception 'Business not found';
  end if;
  if me = biz.owner_user_id
     or exists (select 1 from public.business_members m where m.business_id = p_business and m.user_id = me) then
    raise exception 'Use the business portal inbox to reply to customers';
  end if;

  if p_unit is not null and public.business_of_unit(p_unit) is distinct from p_business then
    raise exception 'Room does not belong to this business';
  end if;
  if p_listing is not null and not exists (
    select 1 from public.marketplace_listings l where l.id = p_listing and l.business_id = p_business
  ) then
    raise exception 'Listing does not belong to this business';
  end if;
  if p_food_order is not null and not exists (
    select 1 from public.food_orders o where o.id = p_food_order and o.business_id = p_business and o.student_id = me
  ) then
    raise exception 'Order not found';
  end if;

  subj := coalesce(nullif(left(trim(coalesce(p_subject, '')), 140), ''), biz.display_name);

  if p_unit is not null then
    select c.id, e.id, e.status
      into conv_id, enq_id, enq_status
      from public.conversations c
      join public.listing_enquiries e on e.id = c.listing_enquiry_id
     where c.business_id = p_business
       and c.created_by = me
       and e.unit_id = p_unit
     order by (e.status = 'open') desc, c.updated_at desc
     limit 1;
  elsif p_listing is not null then
    select c.id, e.id, e.status
      into conv_id, enq_id, enq_status
      from public.conversations c
      join public.listing_enquiries e on e.id = c.listing_enquiry_id
     where c.business_id = p_business
       and c.created_by = me
       and e.marketplace_listing_id = p_listing
     order by (e.status = 'open') desc, c.updated_at desc
     limit 1;
  elsif p_food_order is not null then
    select c.id into conv_id
      from public.conversations c
     where c.business_id = p_business
       and c.created_by = me
       and c.food_order_id = p_food_order
     order by c.updated_at desc
     limit 1;
  else
    select c.id into conv_id
      from public.conversations c
     where c.business_id = p_business
       and c.created_by = me
       and c.kind = kind
       and c.listing_enquiry_id is null
       and c.food_order_id is null
     order by c.updated_at desc
     limit 1;
  end if;

  if (p_unit is not null or p_listing is not null or kind = 'listing') then
    if enq_id is null or enq_status = 'resolved' then
      insert into public.listing_enquiries (
        unit_id, marketplace_listing_id, business_id, student_id, subject, message, status
      )
      values (
        p_unit, p_listing, p_business, me, subj, coalesce(msg, subj), 'open'
      )
      returning id into enq_id;
      is_new_enquiry := true;
    end if;
  end if;

  if conv_id is null then
    insert into public.conversations (
      kind, subject, business_id, listing_enquiry_id, food_order_id, created_by, send_policy
    )
    values (
      kind, subj, p_business, enq_id, p_food_order, me, 'all'
    )
    returning id into conv_id;
  elsif enq_id is not null then
    update public.conversations
       set listing_enquiry_id = enq_id,
           subject = coalesce(nullif(subject, ''), subj),
           updated_at = now()
     where id = conv_id
       and listing_enquiry_id is distinct from enq_id;
  end if;

  insert into public.conversation_participants (conversation_id, user_id, role, archived)
  values (conv_id, me, 'member', false)
  on conflict (conversation_id, user_id) do update set archived = false;

  insert into public.conversation_participants (conversation_id, user_id, role)
  values (conv_id, biz.owner_user_id, 'owner_business')
  on conflict (conversation_id, user_id) do nothing;

  insert into public.conversation_participants (conversation_id, user_id, role)
  select conv_id, m.user_id, 'owner_business'
    from public.business_members m
   where m.business_id = p_business
  on conflict (conversation_id, user_id) do nothing;

  if msg is not null and not exists (
    select 1 from public.messages m
     where m.conversation_id = conv_id
       and m.sender_id = me
       and m.body = msg
       and m.created_at >= now() - interval '5 seconds'
  ) then
    insert into public.messages (conversation_id, sender_id, message_type, body)
    values (conv_id, me, 'text', msg);
  end if;

  update public.conversations set updated_at = now() where id = conv_id;

  if is_new_enquiry then
    perform public.notify_business_team(
      p_business,
      'New enquiry',
      left(subj, 120),
      '/listings/enquiries'
    );
  end if;

  return conv_id;
end;
$function$;

revoke all on function public.start_business_chat(uuid, text, text, text, uuid, uuid, uuid) from public, anon;
grant execute on function public.start_business_chat(uuid, text, text, text, uuid, uuid, uuid) to authenticated;

create or replace function public.sync_business_member_chats()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'INSERT' then
    insert into public.conversation_participants (conversation_id, user_id, role)
    select c.id, new.user_id, 'owner_business'
      from public.conversations c
     where c.business_id = new.business_id
    on conflict (conversation_id, user_id) do nothing;
    return new;
  elsif tg_op = 'DELETE' then
    delete from public.conversation_participants cp
     using public.conversations c
     where cp.conversation_id = c.id
       and c.business_id = old.business_id
       and cp.user_id = old.user_id
       and cp.role = 'owner_business'
       and not exists (
         select 1 from public.business_profiles bp
          where bp.id = c.business_id and bp.owner_user_id = old.user_id
       );
    return old;
  end if;
  return null;
end;
$function$;

drop trigger if exists trg_sync_business_member_chats on public.business_members;
create trigger trg_sync_business_member_chats
  after insert or delete on public.business_members
  for each row execute function public.sync_business_member_chats();

-- Backfill existing team members into existing business conversation participants
insert into public.conversation_participants (conversation_id, user_id, role)
select c.id, m.user_id, 'owner_business'
  from public.conversations c
  join public.business_members m on m.business_id = c.business_id
 where c.business_id is not null
on conflict (conversation_id, user_id) do nothing;

create or replace function public.preview_food_promo(
  p_business uuid,
  p_code text,
  p_subtotal numeric default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  promo public.promotions;
  clean_code text := trim(coalesce(p_code, ''));
  sub numeric := greatest(coalesce(p_subtotal, 0), 0);
  disc numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  if clean_code = '' then
    return jsonb_build_object('valid', false, 'discount', 0, 'message', 'Enter a promo code');
  end if;

  select * into promo
    from public.promotions
   where business_id = p_business
     and kind = 'discount_code'
     and lower(code) = lower(clean_code)
   order by created_at desc
   limit 1;

  if not found or not promo.is_active or promo.starts_at > now() or promo.ends_at <= now() then
    return jsonb_build_object('valid', false, 'discount', 0, 'message', 'That code is not valid or has expired');
  end if;
  if promo.max_uses is not null and promo.used_count >= promo.max_uses then
    return jsonb_build_object('valid', false, 'discount', 0, 'message', 'This promo code has reached its limit');
  end if;

  disc := least(
    sub,
    coalesce(round(sub * promo.percent_off / 100.0), 0) + coalesce(promo.amount_off, 0)
  );

  return jsonb_build_object(
    'valid', true,
    'code', promo.code,
    'title', promo.title,
    'discount', disc,
    'percent_off', promo.percent_off,
    'amount_off', promo.amount_off,
    'message', coalesce(promo.title, 'Code applied')
  );
end;
$function$;

revoke all on function public.preview_food_promo(uuid, text, numeric) from public, anon;
grant execute on function public.preview_food_promo(uuid, text, numeric) to authenticated;

create or replace function public.record_rent_payment(
  p_tenancy uuid,
  p_amount numeric,
  p_method text default null,
  p_note text default null
)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  t public.tenancies;
  receipt text;
begin
  select * into t from public.tenancies where id = p_tenancy;
  if t.id is null or not public.can_manage_business(t.business_id) then
    raise exception 'Not allowed';
  end if;
  if t.status not in ('active', 'upcoming') then
    raise exception 'This tenancy is not active';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter a valid amount';
  end if;

  insert into public.rent_receipts (tenancy_id, amount, method, note, created_by)
  values (p_tenancy, round(p_amount, 2), nullif(trim(p_method), ''), nullif(trim(p_note), ''), auth.uid())
  returning receipt_no into receipt;

  update public.tenancies
     set next_due_on = public.add_months_for(coalesce(next_due_on, current_date), rent_period),
         status = 'active',
         reminded_for = null
   where id = p_tenancy;

  perform public.notify_user(
    t.student_id,
    'Rent payment recorded',
    'Receipt ' || receipt || ' for ' || public._naira(round(p_amount, 2)) || '.',
    '/my-room'
  );
  return receipt;
end;
$function$;

create or replace function public.send_rent_reminders()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  windows constant integer[] := array[-168, -24, 0, 24, 72, 168, 720];
  t record;
  sent integer := 0;
  hours_left numeric;
  w integer;
  title text;
  detail text;
  notify_team boolean;
begin
  for t in
    select x.*, u.title as unit_title
      from public.tenancies x
      join public.property_units u on u.id = x.unit_id
     where x.status = 'active' and x.next_due_on is not null
  loop
    hours_left := extract(epoch from ((t.next_due_on::timestamp at time zone 'Africa/Lagos') - now())) / 3600.0;

    if t.reminded_for is distinct from t.next_due_on then
      t.reminded_hours := '{}';
    end if;

    w := null;
    for i in 1 .. array_length(windows, 1) loop
      if hours_left <= windows[i] then w := windows[i]; exit; end if;
    end loop;
    continue when w is null;
    continue when w = any (t.reminded_hours);

    notify_team := false;
    if w = 720 then
      title := 'Rent due in a month';
      detail := 'Rent of ' || public._naira(t.rent_amount) || ' for ' || coalesce(t.unit_title, 'your room') || ' is due on ' || to_char(t.next_due_on, 'DD Mon YYYY') || '.';
    elsif w = 168 then
      title := 'Rent due in a week';
      detail := 'Rent of ' || public._naira(t.rent_amount) || ' for ' || coalesce(t.unit_title, 'your room') || ' is due on ' || to_char(t.next_due_on, 'DD Mon YYYY') || '.';
    elsif w = 72 then
      title := 'Rent due in 3 days';
      detail := 'Rent of ' || public._naira(t.rent_amount) || ' for ' || coalesce(t.unit_title, 'your room') || ' is due on ' || to_char(t.next_due_on, 'DD Mon YYYY') || '.';
    elsif w = 24 then
      title := 'Rent due in 24 hours';
      detail := 'Rent of ' || public._naira(t.rent_amount) || ' for ' || coalesce(t.unit_title, 'your room') || ' is due tomorrow.';
    elsif w = 0 then
      title := 'Rent is due today';
      detail := 'Rent of ' || public._naira(t.rent_amount) || ' for ' || coalesce(t.unit_title, 'your room') || ' is due today.';
      notify_team := true;
    elsif w = -24 then
      title := 'Your rent is overdue';
      detail := 'Rent of ' || public._naira(t.rent_amount) || ' for ' || coalesce(t.unit_title, 'your room') || ' was due on ' || to_char(t.next_due_on, 'DD Mon YYYY') || '.';
      notify_team := true;
    else
      title := 'Rent is a week overdue';
      detail := 'Rent of ' || public._naira(t.rent_amount) || ' for ' || coalesce(t.unit_title, 'your room') || ' was due on ' || to_char(t.next_due_on, 'DD Mon YYYY') || '.';
      notify_team := true;
    end if;

    perform public.notify_user(t.student_id, title, detail, '/apartment');
    if notify_team then
      perform public.notify_business_team(
        t.business_id,
        case when w = 0 then 'Rent due today' else 'Rent overdue' end,
        coalesce(t.unit_title, 'A room') || ' rent was due ' || to_char(t.next_due_on, 'DD Mon') || '.',
        '/tenancies'
      );
    end if;

    update public.tenancies
       set reminded_for = t.next_due_on,
           reminded_hours = (
             select coalesce(array_agg(distinct v), '{}')
               from unnest(t.reminded_hours || array(select x from unnest(windows) x where x >= w)) v
           )
     where id = t.id;
    sent := sent + 1;
  end loop;
  return sent;
end;
$function$;

create or replace function public.create_tenancy(
  p_unit uuid,
  p_email text,
  p_start date,
  p_end date,
  p_rent numeric,
  p_period text default 'year',
  p_next_due date default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  biz uuid := public.business_of_unit(p_unit);
  student uuid;
  new_id uuid;
  unit_title text;
  period text := coalesce(nullif(trim(p_period), ''), 'year');
begin
  if biz is null or not public.can_manage_business(biz) then
    raise exception 'Not allowed';
  end if;
  if p_rent is null or p_rent < 0 then
    raise exception 'Enter a valid rent amount';
  end if;
  if period not in ('year', 'session', 'semester', 'term', 'quarter', 'month') then
    raise exception 'Choose a rent period';
  end if;
  select id into student from auth.users where lower(email) = lower(trim(coalesce(p_email, '')));
  if student is null then
    raise exception 'No CampusOS account uses that email. Ask the student to sign up first.';
  end if;
  if student = (select owner_user_id from public.business_profiles where id = biz)
     or exists (select 1 from public.business_members m where m.business_id = biz and m.user_id = student) then
    raise exception 'You cannot rent to your own team';
  end if;

  begin
    insert into public.tenancies (unit_id, business_id, student_id, start_date, end_date, rent_amount, rent_period, next_due_on, status, checklist)
    values (
      p_unit, biz, student, coalesce(p_start, current_date), p_end, round(p_rent, 2), period,
      coalesce(p_next_due, public.add_months_for(coalesce(p_start, current_date), period)),
      case when coalesce(p_start, current_date) > current_date then 'upcoming' else 'active' end,
      jsonb_build_array(
        jsonb_build_object('label', 'Inspect the room and note any damage', 'done', false),
        jsonb_build_object('label', 'Photograph the room condition', 'done', false),
        jsonb_build_object('label', 'Record the meter readings', 'done', false),
        jsonb_build_object('label', 'Collect your keys', 'done', false),
        jsonb_build_object('label', 'Sign the tenancy agreement', 'done', false)
      )
    ) returning id into new_id;
  exception when unique_violation then
    raise exception 'This room already has a tenant. End that tenancy first.';
  end;

  update public.property_units set status = 'occupied' where id = p_unit;
  select title into unit_title from public.property_units where id = p_unit;
  perform public.notify_user(
    student,
    'Your room is ready on CampusOS',
    'Your move-in checklist and rent receipts for ' || coalesce(unit_title, 'your room') || ' are in My room.',
    '/my-room'
  );
  return new_id;
end;
$function$;

create or replace function public.create_housing_offer(
  p_inspection uuid,
  p_amount numeric,
  p_period text default 'year',
  p_start date default null,
  p_valid_days integer default 3
)
returns payment_requests
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  i public.inspection_requests;
  biz uuid;
  unit_title text;
  r public.payment_requests;
begin
  select * into i from public.inspection_requests where id = p_inspection;
  if not found then
    raise exception 'Viewing not found';
  end if;
  biz := public.business_of_unit(i.unit_id);
  if biz is null or not public.can_manage_business(biz) then
    raise exception 'Not allowed';
  end if;
  if i.status <> 'completed' then
    raise exception 'Mark the viewing as completed first';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > public.setting_num('wallet_cap', 200000) then
    raise exception 'Enter an amount up to %', public._naira(public.setting_num('wallet_cap', 200000));
  end if;
  if coalesce(p_period, '') not in ('year', 'session', 'semester', 'term', 'quarter', 'month') then
    raise exception 'Choose a rent period';
  end if;
  if exists (select 1 from public.payment_requests q where q.inspection_id = p_inspection and q.status = 'pending') then
    raise exception 'An offer is already waiting for this student';
  end if;
  if exists (select 1 from public.payment_requests q where q.unit_id = i.unit_id and q.status = 'pending') then
    raise exception 'Another offer is already waiting for this room';
  end if;
  if exists (select 1 from public.tenancies t where t.unit_id = i.unit_id and t.status in ('active', 'upcoming')) then
    raise exception 'This room already has a tenant';
  end if;

  select title into unit_title from public.property_units where id = i.unit_id;
  insert into public.payment_requests (business_id, student_id, kind, title, amount, due_on, created_by, unit_id, inspection_id, rent_period, start_on)
  values (
    biz, i.student_id, 'rent', left('Rent · ' || coalesce(unit_title, 'Room'), 120), round(p_amount, 2),
    current_date + greatest(1, least(coalesce(p_valid_days, 3), 14)), auth.uid(), i.unit_id, i.id, p_period, p_start
  )
  returning * into r;

  update public.property_units set status = 'reserved' where id = i.unit_id and status = 'available';

  perform public.notify_user(
    i.student_id,
    'Offer for ' || coalesce(unit_title, 'your room'),
    public._naira(r.amount) || ' per ' || p_period || '. Pay to move in, or choose Not for me.',
    '/viewings'
  );
  return r;
end;
$function$;

create or replace function public.notify_housing_match()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  p record;
  pref_type text[];
  yearly numeric;
begin
  if not new.is_published or coalesce(new.status::text, 'available') not in ('available', 'vacant', 'open') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.is_published then
    return new;
  end if;
  select id, campus_id, area_id, title into p from public.properties where id = new.property_id;
  if p.id is null then
    return new;
  end if;

  pref_type := case new.unit_type::text
    when 'hostel_bed' then array['hostel', 'hostel_bed']
    when 'room' then array['single_room', 'room_and_parlour', 'room']
    when 'self_contained' then array['self_contain', 'self_contained']
    when 'shared_apartment' then array['shared_room', 'flat', 'shared_apartment']
    else array[new.unit_type::text] end;

  yearly := coalesce(new.rent_base, 0) * case new.rent_period::text
    when 'month' then 12
    when 'quarter' then 4
    when 'term' then 3
    when 'semester' then 2
    else 1 end;

  insert into public.notifications (user_id, title, body, link)
  select hp.user_id,
         'New room that fits you',
         coalesce(new.title, p.title, 'A room') || ' · ' || public._naira(coalesce(new.rent_base, 0)) || ' / ' || coalesce(new.rent_period::text, 'year'),
         '/housing/' || new.id::text
    from public.housing_preferences hp
    join public.campus_memberships cm on cm.user_id = hp.user_id and cm.is_primary
   where hp.alerts_enabled
     and cm.campus_id = p.campus_id
     and (hp.preferred_area_id is null or p.area_id = hp.preferred_area_id)
     and (hp.max_budget is null or yearly <= hp.max_budget * case hp.budget_period
           when 'month' then 12
           when 'quarter' then 4
           when 'term' then 3
           when 'semester' then 2
           else 1 end)
     and (coalesce(cardinality(hp.accommodation_types), 0) = 0 or hp.accommodation_types && pref_type)
     and public.wants_alert(hp.user_id, 'housing_alerts')
   limit 500;
  return new;
end;
$function$;

create or replace function public.market_sweep()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o public.market_orders;
  n integer := 0;
  expired_listings integer := 0;
begin
  for o in select * from public.market_orders where status = 'awaiting_seller' and accept_by < now() for update skip locked loop
    update public.market_orders set status = 'expired', updated_at = now() where id = o.id returning * into o;
    perform public._market_refund_buyer(o, o.amount, 'Order expired',
      'The seller did not accept "' || o.title || '" in time. ' || public._naira(o.amount) || ' is back in your wallet.');
    perform public._market_notify_seller(o, 'Order expired', 'You did not accept "' || o.title || '" in time, so the buyer was refunded.');
    n := n + 1;
  end loop;

  for o in select * from public.market_orders where status = 'accepted' and handover_by is not null and handover_by < now() for update skip locked loop
    update public.market_orders set status = 'expired', cancel_requested_by = null, updated_at = now() where id = o.id returning * into o;
    perform public._market_refund_buyer(o, o.amount, 'Order expired',
      'The handover for "' || o.title || '" was not completed in time. ' || public._naira(o.amount) || ' is back in your wallet.');
    perform public._market_notify_seller(o, 'Order expired', 'The handover for "' || o.title || '" was not completed in time, so the buyer was refunded.');
    n := n + 1;
  end loop;

  for o in select * from public.market_orders where status = 'seller_confirmed' and release_at <= now() for update skip locked loop
    perform public._market_release(o);
    n := n + 1;
  end loop;

  update public.marketplace_listings
     set status = 'expired',
         updated_at = now()
   where status = 'active'
     and expires_at is not null
     and expires_at <= now();
  get diagnostics expired_listings = row_count;

  return n + expired_listings;
end;
$function$;

create or replace function public.business_insights(p_business uuid, p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  since timestamptz := now() - make_interval(days => greatest(1, least(p_days, 180)));
  result jsonb;
begin
  if not public.can_manage_business(p_business) then raise exception 'Not allowed'; end if;

  select jsonb_build_object(
    'days', greatest(1, least(p_days, 180)),
    'views', (select count(*) from public.analytics_events e where e.business_id = p_business and e.event_name = 'view' and e.created_at >= since),
    'saves', (select count(*) from public.saved_units s join public.property_units u on u.id = s.unit_id
              where public.business_of_unit(u.id) = p_business and s.created_at >= since),
    'chats', (select count(*) from public.conversations c where c.business_id = p_business and c.created_at >= since),
    'enquiries', (select count(*) from public.listing_enquiries q where q.business_id = p_business and q.created_at >= since),
    'viewings', (select count(*) from public.inspection_requests r where public.business_of_unit(r.unit_id) = p_business and r.created_at >= since),
    'orders', (select count(*) from public.food_orders o where o.business_id = p_business and o.created_at >= since
               and o.status not in ('declined', 'cancelled', 'payment_failed', 'expired')),
    'revenue', coalesce((select sum(o.total) from public.food_orders o where o.business_id = p_business and o.created_at >= since
               and o.status in ('completed', 'collected')), 0),
    'market_orders', (select count(*) from public.market_orders m where m.seller_business_id = p_business and m.created_at >= since
               and m.status not in ('declined', 'cancelled', 'expired')),
    'market_revenue', coalesce((select sum(coalesce(m.seller_amount, m.amount)) from public.market_orders m where m.seller_business_id = p_business and m.created_at >= since
               and m.status in ('completed', 'resolved')), 0),
    'paid_requests', (select count(*) from public.payment_requests pr where pr.business_id = p_business and pr.status = 'paid' and pr.paid_at >= since),
    'requests_revenue', coalesce((select sum(pr.amount - coalesce(pr.commission, 0)) from public.payment_requests pr where pr.business_id = p_business and pr.status = 'paid' and pr.paid_at >= since), 0),
    'rating', (select jsonb_build_object('avg', round(avg(rating)::numeric, 1), 'count', count(*)) from public.business_reviews where business_id = p_business and not is_hidden),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d::date,
        'views', (select count(*) from public.analytics_events e where e.business_id = p_business and e.event_name = 'view' and (e.created_at at time zone 'Africa/Lagos')::date = d::date),
        'orders', (select count(*) from public.food_orders o where o.business_id = p_business and (o.created_at at time zone 'Africa/Lagos')::date = d::date
                   and o.status not in ('declined', 'cancelled', 'payment_failed', 'expired'))
      ) order by d)
      from generate_series((since at time zone 'Africa/Lagos')::date, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d
    ), '[]'::jsonb),
    'top_items', coalesce((
      select jsonb_agg(x) from (
        select jsonb_build_object('name', i.name, 'quantity', sum(i.quantity), 'revenue', sum(i.quantity * i.unit_price)) x
        from public.food_order_items i join public.food_orders o on o.id = i.order_id
        where o.business_id = p_business and o.created_at >= since and o.status not in ('declined', 'cancelled', 'payment_failed', 'expired')
        group by i.name order by sum(i.quantity) desc limit 5
      ) t
    ), '[]'::jsonb),
    'peak_hours', coalesce((
      select jsonb_agg(jsonb_build_object('hour', h, 'orders', c) order by h)
      from (
        select extract(hour from (o.created_at at time zone 'Africa/Lagos'))::int h, count(*) c
        from public.food_orders o
        where o.business_id = p_business and o.created_at >= since and o.status not in ('declined', 'cancelled', 'payment_failed', 'expired')
        group by 1
      ) t
    ), '[]'::jsonb),
    'top_listings', coalesce((
      select jsonb_agg(x) from (
        select jsonb_build_object('entity_type', e.entity_type, 'entity_id', e.entity_id, 'views', count(*),
          'title', coalesce(
            (select u.title from public.property_units u where u.id = e.entity_id and e.entity_type = 'property_unit'),
            (select l.title from public.marketplace_listings l where l.id = e.entity_id and e.entity_type = 'marketplace_listing'),
            (select b.display_name from public.business_profiles b where b.id = e.entity_id and e.entity_type = 'business'),
            'Listing')) x
        from public.analytics_events e
        where e.business_id = p_business and e.event_name = 'view' and e.created_at >= since and e.entity_id is not null
        group by e.entity_type, e.entity_id order by count(*) desc limit 5
      ) t
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$function$;
