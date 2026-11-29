-- Rental flow fixes found while testing student <-> business flows end to end.

-- 1. The portal dashboard reads these keys. A later version (for the Business app) replaced
--    them, so the "Today" tiles showed "undefined". Return both sets of keys.
create or replace function public.business_today(p_business uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b public.business_profiles;
  day_start timestamptz := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
begin
  if not public.can_operate_business(p_business) then raise exception 'Not allowed'; end if;
  select * into b from public.business_profiles where id = p_business;
  return jsonb_build_object(
    -- Portal dashboard
    'orders_today', (select count(*) from public.food_orders o where o.business_id = p_business and o.created_at >= day_start
                     and o.status not in ('declined', 'cancelled', 'payment_failed', 'expired')),
    'revenue_today', coalesce((select sum(o.total) from public.food_orders o where o.business_id = p_business and o.created_at >= day_start
                     and o.status in ('completed', 'collected')), 0),
    'new_orders', (select count(*) from public.food_orders o where o.business_id = p_business and o.status = 'placed'),
    'in_kitchen', (select count(*) from public.food_orders o where o.business_id = p_business and o.status in ('accepted', 'preparing')),
    'open_enquiries', (select count(*) from public.listing_enquiries q where q.business_id = p_business and q.status = 'open'),
    'viewings_pending', (select count(*) from public.inspection_requests r where public.business_of_unit(r.unit_id) = p_business and r.status = 'requested'),
    'viewings_today', (select count(*) from public.inspection_requests r where public.business_of_unit(r.unit_id) = p_business and r.status = 'accepted'
                       and r.preferred_at >= day_start and r.preferred_at < day_start + interval '1 day'),
    'rent_due_soon', (select count(*) from public.tenancies t where t.business_id = p_business and t.status = 'active' and t.next_due_on <= current_date + 7),
    'open_reports', (select count(*) from public.reports r where r.business_id = p_business and r.status in ('open', 'reviewing') and r.business_response is null),
    'rating', (select jsonb_build_object('avg', round(avg(rating)::numeric, 1), 'count', count(*)) from public.business_reviews where business_id = p_business and not is_hidden),
    -- Business app
    'business_id', b.id,
    'name', b.display_name,
    'type', b.business_type::text,
    'accepting_orders', b.accepting_orders,
    'orders_new', (select count(*) from public.food_orders o where o.business_id = p_business and o.status = 'placed'),
    'orders_active', (select count(*) from public.food_orders o where o.business_id = p_business and o.status in ('accepted', 'preparing', 'ready')),
    'balance', public._business_balance(p_business),
    'pending', public.business_pending(p_business),
    'live_sessions', (select count(*) from public.room_sessions s join public.rooms r on r.id = s.room_id where r.business_id = p_business and s.status = 'live'),
    'next_sessions', coalesce((select jsonb_agg(x) from (
        select jsonb_build_object('id', s.id, 'room', r.title, 'title', s.title, 'starts_at', s.scheduled_at, 'mode', s.mode) x
          from public.room_sessions s join public.rooms r on r.id = s.room_id
         where r.business_id = p_business and s.status = 'scheduled' and s.scheduled_at > now()
         order by s.scheduled_at limit 5) q), '[]'::jsonb),
    'unread_alerts', (select count(*) from public.notifications n where n.user_id = auth.uid() and n.app_audience in ('business', 'all') and not n.is_read)
  );
end;
$$;

-- 2. Students could update their own viewing row freely (for example mark it "completed"
--    to unlock a review). Students may now only cancel, or accept a new time the agent proposed.
create or replace function public.guard_inspection_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new; -- cron jobs and service tasks
  end if;
  if new.student_id is distinct from old.student_id or new.unit_id is distinct from old.unit_id then
    raise exception 'A booking can''t be moved to another room or person';
  end if;
  if public.can_operate_business(public.business_of_unit(old.unit_id)) or public.is_staff() then
    return new;
  end if;
  if auth.uid() = old.student_id then
    if new.slot_id is distinct from old.slot_id
       or new.preferred_at is distinct from old.preferred_at
       or new.provider_note is distinct from old.provider_note
       or new.message is distinct from old.message then
      raise exception 'Only the agent can change the time of a viewing';
    end if;
    if new.status is distinct from old.status and not (
         (new.status::text = 'cancelled' and old.status::text in ('requested', 'accepted', 'rescheduled'))
      or (new.status::text = 'accepted' and old.status::text = 'rescheduled')
    ) then
      raise exception 'You can cancel this booking or accept a new time';
    end if;
    return new;
  end if;
  raise exception 'Not allowed';
end;
$$;

drop trigger if exists inspection_requests_guard on public.inspection_requests;
create trigger inspection_requests_guard
before update on public.inspection_requests
for each row execute function public.guard_inspection_update();

-- 3. When the student cancels or accepts a new time, tell the agent (not the student).
create or replace function public.notify_inspection_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  unit_title text;
  who text;
begin
  if new.status is not distinct from old.status then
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
$$;

-- 4. Offers past their date can't be paid (the hourly sweep may not have closed them yet),
--    and the agent's "Payment received" link opens a page managers can see.
create or replace function public.pay_payment_request(p_request uuid)
returns public.payment_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.payment_requests;
  biz public.business_profiles;
  t public.tenancies;
  pct numeric;
  comm numeric;
  receipt text;
  starts date;
  tid uuid;
  unit_title text;
begin
  select * into r from public.payment_requests where id = p_request for update;
  if not found or r.student_id <> auth.uid() then
    raise exception 'Request not found';
  end if;
  if r.status <> 'pending' then
    raise exception 'This request is already %', r.status;
  end if;
  if r.inspection_id is not null and r.due_on is not null and r.due_on < (now() at time zone 'Africa/Lagos')::date then
    raise exception 'This offer has expired. Ask the agent to send a new one.';
  end if;
  select * into biz from public.business_profiles where id = r.business_id;

  if r.kind = 'rent' and r.tenancy_id is null and r.unit_id is not null then
    if exists (select 1 from public.tenancies x where x.unit_id = r.unit_id and x.status in ('active', 'upcoming')) then
      raise exception 'This room is no longer available';
    end if;
  end if;

  pct := case when r.kind = 'service_fee' then public.setting_num('marketplace_commission_pct', 2) else public.setting_num('rent_commission_pct', 5) end;
  comm := round(r.amount * pct / 100, 2);

  perform public.wallet_apply(r.student_id, -r.amount, 'spend', 'payment_request', 'payment_request', r.id, 'preq_' || r.id, r.title);
  insert into public.business_entries (business_id, kind, amount, reference, note)
  values (r.business_id, 'sale', r.amount, 'preq_sale_' || r.id, r.title)
  on conflict (reference) do nothing;
  if comm > 0 then
    insert into public.business_entries (business_id, kind, amount, reference, note)
    values (r.business_id, 'commission', -comm, 'preq_comm_' || r.id, 'CampusOS commission')
    on conflict (reference) do nothing;
  end if;
  update public.payment_requests set status = 'paid', paid_at = now(), commission = comm where id = r.id returning * into r;

  if r.kind = 'rent' and r.tenancy_id is not null then
    select * into t from public.tenancies where id = r.tenancy_id;
    if found and t.status in ('active', 'upcoming') then
      insert into public.rent_receipts (tenancy_id, amount, method, note, created_by)
      values (t.id, r.amount, 'CampusOS wallet', r.title, r.student_id)
      returning receipt_no into receipt;
      update public.tenancies
      set next_due_on = public.add_months_for(coalesce(next_due_on, current_date), rent_period),
          status = case when start_date > current_date then 'upcoming' else 'active' end,
          reminded_for = null
      where id = t.id;
    end if;
  elsif r.kind = 'rent' and r.tenancy_id is null and r.unit_id is not null then
    -- First payment from an offer: the student becomes the tenant.
    starts := coalesce(r.start_on, current_date);
    begin
      insert into public.tenancies (unit_id, business_id, student_id, start_date, rent_amount, rent_period, next_due_on, status, checklist)
      values (
        r.unit_id, r.business_id, r.student_id, starts, r.amount, coalesce(r.rent_period, 'year'),
        public.add_months_for(starts, coalesce(r.rent_period, 'year')),
        case when starts > current_date then 'upcoming' else 'active' end,
        jsonb_build_array(
          jsonb_build_object('label', 'Inspect the room and note any damage', 'done', false),
          jsonb_build_object('label', 'Photograph the room condition', 'done', false),
          jsonb_build_object('label', 'Record the meter readings', 'done', false),
          jsonb_build_object('label', 'Collect your keys', 'done', false),
          jsonb_build_object('label', 'Sign the tenancy agreement', 'done', false)
        )
      ) returning id into tid;
    exception when unique_violation then
      raise exception 'This room is no longer available';
    end;
    update public.payment_requests set tenancy_id = tid where id = r.id returning * into r;
    insert into public.rent_receipts (tenancy_id, amount, method, note, created_by)
    values (tid, r.amount, 'CampusOS wallet', r.title, r.student_id);
    update public.property_units set status = 'occupied' where id = r.unit_id;
    -- Any other offer for this room is no longer possible.
    update public.payment_requests set status = 'cancelled' where unit_id = r.unit_id and status = 'pending' and id <> r.id;
    select title into unit_title from public.property_units where id = r.unit_id;
    perform public.notify_user(r.student_id, 'You are moving in', 'Your move-in checklist and rent receipts for ' || coalesce(unit_title, 'your room') || ' are in My apartment.', '/apartment');
  end if;

  perform public.notify_business_team(
    r.business_id,
    'Payment received',
    '₦' || r.amount::text || ' for "' || r.title || '" was paid. ₦' || (r.amount - comm)::text || ' was added to your balance.',
    case when r.kind = 'rent' and r.unit_id is not null then '/tenancies' else '/requests' end
  );
  return r;
end;
$$;

-- 5. Rent, payment requests and tenancy updates belong in the student's Money tab.
create or replace function public.notification_category_for(p_link text, p_title text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_link is null then 'general'
    when p_link ~ '^/(billing|wallet|payment-security|orders|market-orders|listings/orders|listings/market-orders|payments|requests|receipt|apartment|my-room|tenancies|payouts)' then 'money'
    when p_link ~ '^/(study/(class|classes|exams|assignments|planner|timetable)|school|roles)' then 'school'
    when p_link ~ '^/(study/groups|rooms|community)' then 'rooms'
    when p_link ~ '^/(post|feed|people|profile/)' then 'mentions'
    when p_title like 'Campus announcement:%' then 'school'
    else 'general'
  end
$$;

-- 6. Nothing moved an upcoming tenancy to active on its start date, so it never got rent
--    reminders. Run hourly with the other housing jobs.
create or replace function public.activate_due_tenancies()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  with moved as (
    update public.tenancies
       set status = 'active'
     where status = 'upcoming'
       and start_date <= (now() at time zone 'Africa/Lagos')::date
    returning id, student_id
  )
  select count(*) into n from moved;
  return n;
end;
$$;

revoke all on function public.activate_due_tenancies() from public, anon, authenticated;

select cron.unschedule('campusos-activate-tenancies')
where exists (select 1 from cron.job where jobname = 'campusos-activate-tenancies');
select cron.schedule('campusos-activate-tenancies', '2 * * * *', 'select public.activate_due_tenancies()');

select public.activate_due_tenancies();
