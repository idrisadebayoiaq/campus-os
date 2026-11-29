-- Food orders: close the money and status holes end to end.
--  * Every status change (including SECURITY DEFINER paths such as business_sync) now follows the kitchen/student rules.
--    Only confirm_food_delivery / confirm_food_received (code or student) can finish an order.
--  * Direct app updates may only touch the status (plus prep time / reason for kitchens).
--  * Kitchens can cancel and refund an order that is already out (e.g. after a delivery problem).
--  * Refund requests only for delivered orders (refunds trigger, so it holds whichever request_refund version is live).
--    Refund decisions are row-locked and zero amounts never hit the ledger.
--  * Notifications: kitchens hear about cancellations / expiries / student confirmations; the student gets one message
--    with the refund folded in.
--  * Sweep: unanswered orders expire (refund) after food_accept_minutes (30), stuck orders after food_stale_hours (12),
--    kitchens get one nudge for late orders and open delivery problems.

-- A refund request on an order that is still live would park the payment as refund_requested, and a later
-- cancel/decline would then skip the automatic refund. Live orders are cancelled/declined instead.
create or replace function public.food_refund_request_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.status = 'requested'
     and not exists (select 1 from public.food_orders o where o.id = new.order_id and o.status in ('completed', 'collected')) then
    raise exception 'You can ask for a refund once the order has been delivered. To stop an order, cancel it before the kitchen accepts it.';
  end if;
  return new;
end;
$function$;

revoke all on function public.food_refund_request_guard() from public, anon, authenticated;

drop trigger if exists refunds_request_guard on public.refunds;
create trigger refunds_request_guard
  before insert on public.refunds
  for each row execute function public.food_refund_request_guard();

create or replace function public.guard_food_order_update()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  trusted boolean := current_user not in ('authenticated', 'anon');
  is_vendor boolean;
begin
  -- Cron jobs, payment webhooks (service role) and platform staff may change anything.
  if me is null or public.is_staff() then
    return new;
  end if;

  is_vendor := public.can_operate_business(old.business_id);

  if not trusted then
    if is_vendor then
      if (to_jsonb(new) - array['status', 'prep_minutes', 'decline_reason', 'updated_at'])
         is distinct from (to_jsonb(old) - array['status', 'prep_minutes', 'decline_reason', 'updated_at']) then
        raise exception 'Order details cannot be changed';
      end if;
    elsif me = old.student_id then
      if (to_jsonb(new) - array['status', 'updated_at']) is distinct from (to_jsonb(old) - array['status', 'updated_at']) then
        raise exception 'Order details cannot be changed';
      end if;
    else
      raise exception 'Not allowed';
    end if;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  -- Finishing an order is only done by confirm_food_delivery (student's code) or confirm_food_received (the student).
  if trusted and old.status = 'ready' and new.status = 'completed'
     and coalesce(current_setting('campusos.food_finish', true), '') = old.id::text then
    return new;
  end if;

  if me = old.student_id and old.status = 'placed' and new.status = 'cancelled' then
    return new;
  end if;

  if is_vendor then
    if not (
      (old.status = 'placed' and new.status in ('accepted', 'declined'))
      or (old.status = 'accepted' and new.status in ('preparing', 'ready', 'declined'))
      or (old.status = 'preparing' and new.status in ('ready', 'declined'))
      or (old.status = 'ready' and new.status = 'declined')
    ) then
      raise exception '%', case
        when old.status in ('collected', 'completed', 'declined', 'cancelled', 'expired', 'payment_failed') then 'This order is already closed'
        when new.status in ('collected', 'completed') then 'Enter the student''s 4-digit code to finish this order'
        else format('An order cannot move from %s to %s', old.status, new.status)
      end;
    end if;
    if new.status = 'accepted' then
      new.accepted_at := now();
    elsif new.status = 'ready' then
      new.ready_at := now();
    elsif new.status = 'declined' and coalesce(trim(new.decline_reason), '') = '' then
      new.decline_reason := case when old.status = 'placed' then 'The kitchen could not take this order.' else 'The kitchen cancelled this order.' end;
    end if;
    return new;
  end if;

  if me = old.student_id then
    raise exception 'You can only cancel an order before the kitchen accepts it';
  end if;

  raise exception 'Not allowed';
end;
$function$;

create or replace function public.confirm_food_delivery(p_order uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o public.food_orders;
  c public.food_order_codes;
begin
  select * into o from public.food_orders where id = p_order for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if not public.can_operate_business(o.business_id) then
    raise exception 'Not allowed';
  end if;
  if o.status in ('collected', 'completed') then
    return jsonb_build_object('ok', true, 'message', 'Already confirmed');
  end if;
  if o.status in ('declined', 'cancelled', 'expired', 'payment_failed') then
    return jsonb_build_object('ok', false, 'message', 'This order is closed');
  end if;
  if o.status <> 'ready' then
    return jsonb_build_object('ok', false, 'message', 'Mark the order ready first');
  end if;
  select * into c from public.food_order_codes where order_id = p_order for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'No code for this order. Ask the student to confirm in their app.');
  end if;
  if c.attempts >= 5 then
    return jsonb_build_object('ok', false, 'locked', true, 'message', 'Too many wrong codes. Ask the student to confirm in their app.');
  end if;
  if trim(coalesce(p_code, '')) <> c.code then
    update public.food_order_codes set attempts = attempts + 1 where order_id = p_order;
    return jsonb_build_object('ok', false, 'message', 'That code is not right');
  end if;
  perform set_config('campusos.food_finish', p_order::text, true);
  update public.food_orders
     set status = 'completed', delivered_at = now(), delivered_by = 'restaurant'
   where id = p_order;
  perform set_config('campusos.food_finish', '', true);
  return jsonb_build_object('ok', true);
end;
$function$;

create or replace function public.confirm_food_received(p_order uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o public.food_orders;
begin
  select * into o from public.food_orders where id = p_order and student_id = auth.uid() for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if o.status in ('collected', 'completed') then
    return;
  end if;
  if o.status in ('declined', 'cancelled', 'expired', 'payment_failed') then
    raise exception 'This order was closed';
  end if;
  if o.status <> 'ready' then
    raise exception 'Your order is not on its way yet';
  end if;
  perform set_config('campusos.food_finish', p_order::text, true);
  update public.food_orders
     set status = 'completed', delivered_at = now(), delivered_by = 'student'
   where id = p_order;
  perform set_config('campusos.food_finish', '', true);
end;
$function$;

create or replace function public.food_order_money_events()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.payment_status <> 'paid' then
    return new;
  end if;

  if new.status in ('declined', 'cancelled', 'expired') and old.status not in ('declined', 'cancelled', 'expired') then
    if new.payment_method = 'wallet' then
      -- The student hears about the refund in the status message (notify_food_order_status).
      if new.total > 0 then
        perform public.wallet_apply(new.student_id, new.total, 'refund', 'food_order', 'food_order', new.id, 'ord_refund_' || new.id, 'Order ' || new.status);
      end if;
      update public.food_orders set payment_status = 'refunded' where id = new.id;
    elsif new.payment_method = 'card' then
      insert into public.refunds (order_id, business_id, student_id, amount, reason, status, decided_at)
      select new.id, new.business_id, new.student_id, new.total, 'Order ' || new.status, 'approved', now()
       where new.total > 0
      on conflict do nothing;
      update public.food_orders set payment_status = 'refund_requested' where id = new.id;
    end if;
  elsif new.status in ('collected', 'completed') and old.status not in ('collected', 'completed') and new.payment_method = 'wallet' then
    insert into public.business_entries (business_id, kind, amount, order_id, reference, note)
    select new.business_id, v.kind, v.amount, new.id, v.reference, v.note
      from (values
        ('sale', new.total, 'ord_sale_' || new.id, 'Order sale'),
        ('commission', -new.commission, 'ord_comm_' || new.id, 'CampusOS commission')
      ) as v(kind, amount, reference, note)
     where v.amount <> 0
    on conflict (reference) do nothing;
  end if;
  return new;
end;
$function$;

create or replace function public.notify_food_order_status()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  biz_name text;
  delivery boolean := new.fulfilment = 'delivery';
  ref text := coalesce(new.receipt_no, upper(left(replace(new.id::text, '-', ''), 8)));
  dead boolean := new.status in ('declined', 'cancelled', 'expired', 'payment_failed');
  refund_note text := '';
  title text;
  body text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  select display_name into biz_name from public.business_profiles where id = new.business_id;
  biz_name := coalesce(biz_name, 'The kitchen');

  if dead and new.payment_status = 'paid' and new.payment_method = 'wallet' and new.total > 0 then
    refund_note := ' ₦' || to_char(new.total, 'FM999,999,999,990.00') || ' is back in your wallet.';
  end if;

  title := case new.status::text
    when 'accepted' then 'Order accepted'
    when 'preparing' then 'Order being prepared'
    when 'ready' then case when delivery then 'Order on its way' else 'Order ready for pickup' end
    when 'collected' then case when delivery then 'Order delivered' else 'Order collected' end
    when 'completed' then case when delivery then 'Order delivered' else 'Order collected' end
    when 'declined' then case when old.status = 'placed' then 'Order declined' else 'Order cancelled by the kitchen' end
    when 'cancelled' then 'Order cancelled'
    when 'expired' then 'Order expired'
    when 'payment_failed' then 'Payment failed'
    else 'Order update'
  end;

  body := case new.status::text
    when 'accepted' then biz_name || coalesce(' · ready in about ' || new.prep_minutes::text || ' min', '')
    when 'preparing' then biz_name || ' is cooking your order.'
    when 'ready' then biz_name || case when delivery then ' · show your delivery code when it arrives.' else ' · show your code at the counter.' end
    when 'collected' then biz_name || ' · ' || case new.delivered_by when 'auto' then 'closed automatically. Open your receipt any time.' else 'receipt saved in My orders.' end
    when 'completed' then biz_name || ' · ' || case new.delivered_by when 'auto' then 'closed automatically. Open your receipt any time.' else 'receipt saved in My orders.' end
    when 'declined' then biz_name || ' · ' || coalesce(nullif(rtrim(trim(new.decline_reason), '.'), ''), 'could not take this order') || '.' || refund_note
    when 'cancelled' then 'Your order at ' || biz_name || ' was cancelled.' || refund_note
    when 'expired' then case when old.status = 'placed' then biz_name || ' did not respond in time.' else biz_name || ' did not finish your order in time.' end || refund_note
    else biz_name
  end;

  -- No push for something the student just did themselves (cancel / "I received it"); the app confirms it on screen.
  if not (coalesce(auth.uid() = new.student_id, false) and new.status in ('cancelled', 'completed', 'collected')) then
    perform public.notify_user(new.student_id, title, body, '/orders');
  end if;

  if new.status = 'cancelled' then
    perform public.notify_business_team(new.business_id, 'Order cancelled',
      'The student cancelled order ' || ref || '. Do not prepare it.', '/listings/orders');
  elsif new.status = 'expired' then
    perform public.notify_business_team(new.business_id, 'Order expired',
      case when old.status = 'placed'
        then 'Order ' || ref || ' was not accepted in time, so the student was refunded.'
        else 'Order ' || ref || ' stayed open too long, so the student was refunded.' end,
      '/listings/orders');
  elsif new.status in ('completed', 'collected') and new.delivered_by in ('student', 'auto') then
    perform public.notify_business_team(new.business_id,
      case when delivery then 'Order delivered' else 'Order collected' end,
      case when new.delivered_by = 'student' then 'The student confirmed order ' || ref || '.' else 'Order ' || ref || ' was closed automatically.' end,
      '/listings/orders');
  end if;
  return new;
end;
$function$;

create or replace function public.report_food_issue(p_order uuid, p_note text default null::text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o public.food_orders;
begin
  select * into o from public.food_orders where id = p_order and student_id = auth.uid() for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if o.status <> 'ready' then
    raise exception 'You can report a problem while the order is on its way';
  end if;
  if o.issue_reported_at is not null then
    return;
  end if;
  update public.food_orders set issue_reported_at = now() where id = p_order;
  perform public.notify_business_team(o.business_id, 'Delivery problem reported',
    coalesce(nullif(left(trim(coalesce(p_note, '')), 140), ''), 'The student says order ' || o.receipt_no || ' has not arrived.'),
    '/listings/orders');
  perform public.notify_user(o.student_id, 'Problem reported',
    'We told the kitchen about order ' || o.receipt_no || '. Contact support if it is not sorted out.', '/orders');
end;
$function$;

create or replace function public.decide_refund(p_refund uuid, p_approve boolean)
returns refunds
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  r public.refunds;
  o public.food_orders;
  share numeric;
begin
  select * into r from public.refunds where id = p_refund for update;
  if not found or r.status <> 'requested' then
    raise exception 'Refund request not found';
  end if;
  if not exists (select 1 from public.business_profiles b where b.id = r.business_id and b.owner_user_id = auth.uid())
     and not public.is_staff() then
    raise exception 'Only the owner can decide refunds';
  end if;
  select * into o from public.food_orders where id = r.order_id for update;

  update public.refunds
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now()
  where id = r.id
  returning * into r;

  if not p_approve then
    update public.food_orders set payment_status = 'paid' where id = r.order_id;
    if o.payment_method = 'wallet' and o.status in ('collected', 'completed') then
      insert into public.business_entries (business_id, kind, amount, order_id, reference, note)
      select o.business_id, v.kind, v.amount, o.id, v.reference, v.note
        from (values
          ('sale', o.total, 'ord_sale_' || o.id, 'Order sale'),
          ('commission', -o.commission, 'ord_comm_' || o.id, 'CampusOS commission')
        ) as v(kind, amount, reference, note)
       where v.amount <> 0
      on conflict (reference) do nothing;
    end if;
  elsif o.payment_method = 'wallet' then
    perform public.wallet_apply(r.student_id, r.amount, 'refund', 'food_order', 'food_order', o.id, 'refund_' || r.id, 'Refund approved');
    if exists (select 1 from public.business_entries where reference = 'ord_sale_' || o.id) then
      share := case when o.total > 0 then o.commission * r.amount / o.total else 0 end;
      insert into public.business_entries (business_id, kind, amount, order_id, reference, note)
      values (o.business_id, 'refund', -r.amount, o.id, 'refund_' || r.id, 'Refund to student')
      on conflict (reference) do nothing;
      if round(share, 2) > 0 then
        insert into public.business_entries (business_id, kind, amount, order_id, reference, note)
        values (o.business_id, 'commission', round(share, 2), o.id, 'refund_comm_' || r.id, 'Commission returned')
        on conflict (reference) do nothing;
      end if;
    end if;
    update public.refunds set status = 'processed' where id = r.id returning * into r;
    update public.food_orders set payment_status = 'refunded' where id = o.id;
  end if;

  perform public.notify_user(
    r.student_id,
    case when p_approve then 'Refund approved' else 'Refund declined' end,
    case
      when not p_approve then 'The kitchen declined your refund request. Contact support if you need help.'
      when o.payment_method = 'wallet' then '₦' || to_char(r.amount, 'FM999,999,999,990.00') || ' is back in your wallet.'
      else 'Your refund of ₦' || to_char(r.amount, 'FM999,999,999,990.00') || ' is being processed.'
    end,
    case when p_approve and o.payment_method = 'wallet' then '/wallet' else '/orders' end
  );
  return r;
end;
$function$;

create or replace function public.food_delivery_sweep()
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  r record;
  uid uuid;
  accept_mins integer := greatest(5, public.setting_num('food_accept_minutes', 30)::integer);
  stale_hours integer := greatest(2, public.setting_num('food_stale_hours', 12)::integer);
begin
  for r in
    select id, student_id, fulfilment
      from public.food_orders
     where status = 'ready' and issue_reported_at is null
       and coalesce(ready_at, updated_at) < now() - interval '45 minutes'
  loop
    perform public.remind_once('food_arrived', r.id, r.student_id, null,
      case when r.fulfilment = 'delivery' then 'Did your order arrive?' else 'Did you collect your order?' end,
      'Tap to confirm, or report a problem.', '/orders');
  end loop;

  for r in
    select id, student_id
      from public.food_orders
     where status = 'ready' and issue_reported_at is null
       and coalesce(ready_at, updated_at) < now() - interval '5 hours'
  loop
    perform public.remind_once('food_arrived_final', r.id, r.student_id, null,
      'Order will close soon',
      'We will mark it delivered in about an hour. Report a problem now if it has not arrived.', '/orders');
  end loop;

  update public.food_orders
     set status = 'completed', delivered_at = now(), delivered_by = 'auto'
   where status = 'ready' and issue_reported_at is null
     and coalesce(ready_at, updated_at) < now() - interval '6 hours';

  -- Nobody answered: close it so the student's money comes back (refund and alerts run on the status change).
  update public.food_orders
     set status = 'expired'
   where status = 'placed' and created_at < now() - make_interval(mins => accept_mins);

  -- Accepted but never finished.
  update public.food_orders
     set status = 'expired'
   where status in ('accepted', 'preparing') and coalesce(accepted_at, created_at) < now() - make_interval(hours => stale_hours);

  perform set_config('campusos.app_audience', 'business', true);
  for r in
    select o.id, o.business_id, coalesce(o.receipt_no, '') as ref
      from public.food_orders o
     where o.status in ('accepted', 'preparing') and o.accepted_at is not null
       and o.accepted_at + make_interval(mins => coalesce(o.prep_minutes, 20) + 30) < now()
  loop
    for uid in
      select b.owner_user_id from public.business_profiles b where b.id = r.business_id
      union
      select m.user_id from public.business_members m where m.business_id = r.business_id
    loop
      perform public.remind_once('food_late', r.id, uid, null, 'Order running late',
        'Order ' || r.ref || ' is past its ready time. Mark it ready or let the student know.', '/listings/orders');
    end loop;
  end loop;

  for r in
    select o.id, o.business_id, coalesce(o.receipt_no, '') as ref
      from public.food_orders o
     where o.status = 'ready' and o.issue_reported_at < now() - interval '1 hour'
  loop
    for uid in
      select b.owner_user_id from public.business_profiles b where b.id = r.business_id
      union
      select m.user_id from public.business_members m where m.business_id = r.business_id
    loop
      perform public.remind_once('food_issue_open', r.id, uid, null, 'Delivery problem still open',
        'The student says order ' || r.ref || ' has not arrived. Enter their code once it is delivered, or cancel and refund it.', '/listings/orders');
    end loop;
  end loop;
  perform set_config('campusos.app_audience', '', true);
end;
$function$;

create or replace function public.place_food_order(p_business uuid, p_items jsonb, p_notes text default null::text, p_fulfilment text default 'pickup'::text, p_address text default null::text, p_lat double precision default null::double precision, p_lng double precision default null::double precision, p_promo_code text default null::text, p_payment_method text default 'wallet'::text)
returns food_orders
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  biz public.business_profiles;
  ord public.food_orders;
  line jsonb;
  item public.menu_items;
  special public.promotions;
  promo public.promotions;
  grp public.menu_option_groups;
  opt public.menu_options;
  qty integer;
  unit_price numeric;
  opts jsonb;
  picked integer;
  sub numeric := 0;
  lines integer := 0;
  fee numeric := 0;
  disc numeric := 0;
  quote record;
  priced jsonb := '[]'::jsonb;
  opt_id text;
  has_card_account boolean;
  gone_name text;
begin
  if me is null then
    raise exception 'Sign in to place an order';
  end if;
  if p_fulfilment not in ('pickup', 'delivery') then
    raise exception 'Choose pickup or delivery';
  end if;
  if p_payment_method is distinct from 'wallet' then
    raise exception 'Orders are paid from your CampusOS wallet. Update the app and add money to your wallet.';
  end if;

  select * into biz from public.business_profiles
  where id = p_business and business_type = 'food_vendor' and is_active;
  if not found then
    raise exception 'This kitchen is not taking orders';
  end if;
  if biz.campus_id is null then
    raise exception 'This kitchen is not linked to a campus yet';
  end if;
  if not public.business_open_now(p_business) then
    raise exception 'This kitchen is closed right now';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty';
  end if;
  if jsonb_array_length(p_items) > 30 then
    raise exception 'Too many different items in one order';
  end if;

  if (
    select count(*) from public.food_orders
    where student_id = me and business_id = p_business and status in ('placed', 'accepted', 'preparing')
  ) >= 3 then
    raise exception 'You already have 3 open orders with this kitchen';
  end if;

  if p_payment_method = 'wallet' and not public.setting_bool('wallet_enabled', true) then
    raise exception 'The wallet is not available right now';
  end if;

  if p_payment_method = 'card' then
    select exists (
      select 1 from public.business_payment_methods m
      where m.business_id = p_business and m.is_verified and m.paystack_subaccount_code is not null
    ) into has_card_account;
    if not has_card_account then
      raise exception 'This kitchen does not take card payments yet';
    end if;
  end if;

  -- Price every line from the menu (and any live special) before the order exists.
  for line in select * from jsonb_array_elements(p_items) loop
    qty := greatest(1, least(20, coalesce((line->>'quantity')::integer, 1)));
    select * into item from public.menu_items
    where id = (line->>'menu_item_id')::uuid
      and business_id = p_business
      and is_published
      and coalesce(in_stock, true);
    if not found then
      select m.name into gone_name from public.menu_items m
       where m.id = (line->>'menu_item_id')::uuid and m.business_id = p_business;
      raise exception '%', coalesce(gone_name || ' is no longer available. Remove it from your cart and try again.', 'An item in your cart is no longer available');
    end if;

    unit_price := coalesce(item.price, 0);
    select * into special from public.promotions
    where business_id = p_business and kind = 'special' and menu_item_id = item.id
      and is_active and starts_at <= now() and ends_at > now()
    order by special_price asc limit 1;
    if found then
      unit_price := least(unit_price, special.special_price);
    end if;

    opts := '[]'::jsonb;
    for grp in select * from public.menu_option_groups where menu_item_id = item.id order by sort_order loop
      picked := 0;
      for opt_id in select jsonb_array_elements_text(coalesce(line->'option_ids', '[]'::jsonb)) loop
        select * into opt from public.menu_options where id = opt_id::uuid and group_id = grp.id;
        if found then
          if not opt.in_stock then
            raise exception '% is sold out', opt.name;
          end if;
          picked := picked + 1;
          unit_price := unit_price + opt.price_delta;
          opts := opts || jsonb_build_array(jsonb_build_object('group', grp.name, 'name', opt.name, 'price', opt.price_delta));
        end if;
      end loop;
      if grp.required and picked = 0 then
        raise exception 'Choose a % option for %', lower(grp.name), item.name;
      end if;
      if not grp.multi and picked > 1 then
        raise exception 'Pick only one % option for %', lower(grp.name), item.name;
      end if;
    end loop;

    sub := sub + unit_price * qty;
    lines := lines + 1;
    priced := priced || jsonb_build_array(jsonb_build_object(
      'menu_item_id', item.id, 'name', item.name, 'unit_price', unit_price, 'quantity', qty, 'options', opts
    ));
  end loop;

  if p_fulfilment = 'delivery' then
    if coalesce(trim(p_address), '') = '' then
      raise exception 'Add a delivery address';
    end if;
    select * into quote from public.delivery_quote(p_business, p_lat, p_lng);
    if not quote.deliverable then
      raise exception '%', quote.reason;
    end if;
    if sub < quote.min_order then
      raise exception 'Minimum order for delivery is ₦%', quote.min_order;
    end if;
    fee := quote.fee;
  end if;

  if coalesce(trim(p_promo_code), '') <> '' then
    select * into promo from public.promotions
    where business_id = p_business and kind = 'discount_code' and lower(code) = lower(trim(p_promo_code))
      and is_active and starts_at <= now() and ends_at > now()
      and (max_uses is null or used_count < max_uses)
    for update;
    if not found then
      raise exception 'That code is not valid';
    end if;
    disc := least(sub, coalesce(round(sub * promo.percent_off / 100.0), 0) + coalesce(promo.amount_off, 0));
    update public.promotions set used_count = used_count + 1 where id = promo.id;
  end if;

  insert into public.food_orders (
    business_id, campus_id, student_id, status, subtotal, packaging_fee, total, notes,
    fulfilment, delivery_fee, delivery_address, delivery_lat, delivery_lng, discount, promo_code,
    payment_method, payment_status, commission
  )
  values (
    p_business, biz.campus_id, me, 'placed', sub, 0, sub - disc + fee, nullif(trim(p_notes), ''),
    p_fulfilment, fee, case when p_fulfilment = 'delivery' then trim(p_address) end,
    case when p_fulfilment = 'delivery' then p_lat end, case when p_fulfilment = 'delivery' then p_lng end,
    disc, case when disc > 0 then upper(trim(p_promo_code)) end,
    p_payment_method, case when p_payment_method = 'card' then 'pending' else 'unpaid' end,
    round((sub - disc) * public.setting_num('food_commission_pct', 3) / 100, 2)
  )
  returning * into ord;

  if p_payment_method = 'wallet' then
    if ord.total > 0 then
      perform public.wallet_apply(me, -ord.total, 'spend', 'food_order', 'food_order', ord.id, 'ord_spend_' || ord.id, 'Order at ' || biz.display_name);
    end if;
    update public.food_orders set payment_status = 'paid', paid_at = now() where id = ord.id returning * into ord;
  end if;

  insert into public.food_order_items (order_id, menu_item_id, name, unit_price, quantity, options)
  select ord.id, (x->>'menu_item_id')::uuid, x->>'name', (x->>'unit_price')::numeric, (x->>'quantity')::integer, x->'options'
  from jsonb_array_elements(priced) x;

  perform public.notify_business_team(
    p_business,
    case when p_fulfilment = 'delivery' then 'New delivery order' else 'New order' end,
    lines::text || ' item' || case when lines = 1 then '' else 's' end || ' · ₦' || to_char(ord.total, 'FM999,999,999,990.00'),
    '/listings/orders'
  );
  return ord;
end;
$function$;
