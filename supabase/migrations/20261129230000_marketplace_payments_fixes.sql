-- Marketplace purchases, payment requests, refunds and boosts: fixes from the end-to-end audit.
--
-- 1. Money notifications no longer send managers/staff to owner-only pages (/billing, /payouts):
--    _notify_business_money sends the owner /payouts and team members a page they can open
--    (/listings/market-orders, /listings/orders). notify_business_team itself is left to the team-roles migration.
-- 2. Marketplace: one clear notification per outcome (declined / cancelled / expired / dispute decided) with
--    a link to the wallet receipt, seller told when the buyer cancels, staff told about new disputes,
--    expired listings cannot be bought, withdraw-cancel reports when there is nothing to withdraw.
-- 3. Payment requests: kind validated with a readable error, team members cannot bill themselves,
--    generic wording for plain requests, refund links to the wallet receipt.
-- 4. Food refund requests cannot be filed twice (row lock + status check).
-- 5. Boosts: a paid boost is activated even if it was cancelled while the card payment was in flight, and a
--    second boost for the same listing extends the running one instead of overlapping it.
-- 6. Wallet debit notifications open the receipt for that transaction.

-- ---------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------

create or replace function public._naira(p_amount numeric)
returns text
language sql
immutable
set search_path = public
as $$
  select '₦' || regexp_replace(to_char(round(coalesce(p_amount, 0), 2), 'FM999,999,999,990.00'), '\.00$', '');
$$;

-- Money alerts: the owner gets the owner-only page (/payouts); managers and staff, who cannot open it,
-- get their own wording and a page every team member can open, or nothing when p_team_link is null.
create or replace function public._notify_business_money(
  p_business uuid, p_title text, p_owner_body text, p_owner_link text, p_team_body text default null, p_team_link text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
begin
  perform set_config('campusos.app_audience', 'business', true);
  select b.owner_user_id into uid from public.business_profiles b where b.id = p_business;
  perform public.notify_user(uid, p_title, p_owner_body, p_owner_link);
  if p_team_link is not null then
    for uid in
      select m.user_id from public.business_members m
       where m.business_id = p_business
         and m.user_id is distinct from (select b.owner_user_id from public.business_profiles b where b.id = p_business)
    loop
      perform public.notify_user(uid, p_title, coalesce(p_team_body, p_owner_body), p_team_link);
    end loop;
  end if;
  perform set_config('campusos.app_audience', '', true);
end;
$$;

revoke all on function public._notify_business_money(uuid, text, text, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Marketplace money helpers
-- ---------------------------------------------------------------------------------------------------------

create or replace function public._market_credit_seller(o public.market_orders, p_gross numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  comm numeric := round(p_gross * o.commission_pct / 100, 2);
begin
  if p_gross <= 0 then
    return;
  end if;
  if o.seller_business_id is not null then
    insert into public.business_entries (business_id, kind, amount, reference, note)
    values (o.seller_business_id, 'escrow_release', p_gross, 'mkt_rel_' || o.id, 'Sale: ' || o.title)
    on conflict (reference) do nothing;
    if comm > 0 then
      insert into public.business_entries (business_id, kind, amount, reference, note)
      values (o.seller_business_id, 'commission', -comm, 'mkt_comm_' || o.id, 'CampusOS commission')
      on conflict (reference) do nothing;
    end if;
    perform public._notify_business_money(o.seller_business_id, 'Payment released',
      public._naira(p_gross - comm) || ' for "' || o.title || '" was added to your balance.', '/payouts',
      '"' || o.title || '" is complete and the payment was released to the business.', '/listings/market-orders');
  else
    insert into public.user_entries (user_id, kind, amount, ref_type, ref_id, reference, note)
    values (o.seller_user_id, 'sale', p_gross, 'market_order', o.id, 'mkt_rel_' || o.id, 'Sale: ' || o.title)
    on conflict (reference) do nothing;
    if comm > 0 then
      insert into public.user_entries (user_id, kind, amount, ref_type, ref_id, reference, note)
      values (o.seller_user_id, 'commission', -comm, 'market_order', o.id, 'mkt_comm_' || o.id, 'CampusOS commission')
      on conflict (reference) do nothing;
    end if;
    perform public.notify_user(o.seller_user_id, 'Payment released',
      public._naira(p_gross - comm) || ' for "' || o.title || '" was added to your earnings.', '/earnings');
  end if;
end;
$$;

drop function if exists public._market_refund_buyer(public.market_orders, numeric);

create or replace function public._market_refund_buyer(o public.market_orders, p_amount numeric, p_title text default null, p_body text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.wallet_entries;
begin
  if p_amount <= 0 then
    return;
  end if;
  e := public.wallet_apply(o.buyer_id, p_amount, 'refund', 'marketplace', 'market_order', o.id, 'mkt_refund_' || o.id, 'Refund: ' || o.title);
  perform public.notify_user(
    o.buyer_id,
    coalesce(p_title, 'Refunded to your wallet'),
    coalesce(p_body, public._naira(p_amount) || ' for "' || o.title || '" is back in your wallet.'),
    case when e.id is not null then '/receipt?kind=tx&id=w_' || e.id else '/wallet' end
  );
end;
$$;

revoke all on function public._market_credit_seller(public.market_orders, numeric) from public, anon, authenticated;
revoke all on function public._market_refund_buyer(public.market_orders, numeric, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Marketplace RPCs
-- ---------------------------------------------------------------------------------------------------------

create or replace function public.market_place_order(p_listing uuid)
returns public.market_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  l public.marketplace_listings;
  o public.market_orders;
  new_id uuid := gen_random_uuid();
  cap numeric := public.setting_num('wallet_cap', 200000);
  minimum numeric := public.setting_num('market_min', 500);
  pct numeric := public.setting_num('marketplace_commission_pct', 2);
begin
  if me is null then
    raise exception 'Sign in to buy';
  end if;
  if not public.setting_bool('wallet_enabled', true) then
    raise exception 'The wallet is not available right now';
  end if;
  select * into l from public.marketplace_listings where id = p_listing for update;
  if not found or l.status <> 'active' or (l.expires_at is not null and l.expires_at < now()) then
    raise exception 'This listing is no longer available';
  end if;
  if coalesce(l.price, 0) <= 0 then
    raise exception 'This listing has no price. Message the seller instead.';
  end if;
  if l.price < minimum then
    raise exception 'The smallest order is %', public._naira(minimum);
  end if;
  if l.price > cap then
    raise exception 'This is above the most a wallet can hold (%)', public._naira(cap);
  end if;
  if l.business_id is null and l.seller_user_id is null then
    raise exception 'This listing has no seller';
  end if;
  if l.seller_user_id = me or (l.business_id is not null and public.can_operate_business(l.business_id)) then
    raise exception 'You cannot buy your own listing';
  end if;
  if exists (
    select 1 from public.market_orders m
    where m.listing_id = l.id and m.status in ('awaiting_seller', 'accepted', 'seller_confirmed', 'disputed')
      and (m.buyer_id = me or not l.is_commercial)
  ) then
    raise exception 'A purchase of this listing is already in progress';
  end if;

  perform public.wallet_apply(me, -l.price, 'escrow_hold', 'marketplace', 'market_order', new_id, 'mkt_hold_' || new_id, 'Held for: ' || l.title);

  insert into public.market_orders (
    id, listing_id, title, buyer_id, seller_business_id, seller_user_id, amount, commission_pct, handover_code, accept_by
  ) values (
    new_id, l.id, l.title, me,
    l.business_id, case when l.business_id is null then l.seller_user_id else null end,
    l.price, pct, lpad((floor(random() * 1000000))::int::text, 6, '0'),
    now() + make_interval(hours => public.setting_num('market_accept_hours', 24)::int)
  ) returning * into o;

  perform public._market_notify_seller(o, 'New paid order',
    'Someone paid ' || public._naira(o.amount) || ' for "' || o.title || '". Accept it within '
      || public.setting_num('market_accept_hours', 24)::int || ' hours.');
  return o;
end;
$$;

create or replace function public.market_decline(p_order uuid)
returns public.market_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.market_orders;
  was_accepted boolean;
begin
  select * into o from public.market_orders where id = p_order for update;
  if not found or not public._market_is_seller(o) then
    raise exception 'Not allowed';
  end if;
  if o.status not in ('awaiting_seller', 'accepted') then
    raise exception 'This order can no longer be declined';
  end if;
  was_accepted := o.status = 'accepted';
  update public.market_orders
  set status = case when was_accepted then 'cancelled' else 'declined' end, cancel_requested_by = null, updated_at = now()
  where id = o.id returning * into o;
  perform public._market_refund_buyer(o, o.amount,
    case when was_accepted then 'Seller cancelled your order' else 'Seller declined your order' end,
    case when was_accepted then 'The seller cancelled "' else 'The seller could not take "' end
      || o.title || '". ' || public._naira(o.amount) || ' is back in your wallet.');
  return o;
end;
$$;

create or replace function public.market_buyer_cancel(p_order uuid, p_note text default null)
returns public.market_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.market_orders;
begin
  select * into o from public.market_orders where id = p_order for update;
  if not found or o.buyer_id is distinct from auth.uid() then
    raise exception 'Not allowed';
  end if;
  if o.status = 'awaiting_seller' then
    update public.market_orders set status = 'cancelled', updated_at = now() where id = o.id returning * into o;
    perform public._market_refund_buyer(o, o.amount, 'Order cancelled',
      'You cancelled "' || o.title || '". ' || public._naira(o.amount) || ' is back in your wallet.');
    perform public._market_notify_seller(o, 'Order cancelled',
      'The buyer cancelled "' || o.title || '" before you accepted it. They were refunded.');
  elsif o.status = 'accepted' then
    if o.cancel_requested_by = 'buyer' then
      raise exception 'You already asked to cancel. Wait for the seller to answer.';
    end if;
    update public.market_orders set cancel_requested_by = 'buyer', cancel_note = left(nullif(trim(p_note), ''), 300), updated_at = now()
    where id = o.id returning * into o;
    perform public._market_notify_seller(o, 'Buyer wants to cancel',
      'The buyer asked to cancel "' || o.title || '". Agree to refund them, or decline and the case can go to CampusOS.');
  else
    raise exception 'This order can no longer be cancelled. Open a dispute if there is a problem.';
  end if;
  return o;
end;
$$;

create or replace function public.market_cancel_respond(p_order uuid, p_agree boolean)
returns public.market_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.market_orders;
begin
  select * into o from public.market_orders where id = p_order for update;
  if not found or not public._market_is_seller(o) then
    raise exception 'Not allowed';
  end if;
  if o.status <> 'accepted' or o.cancel_requested_by is distinct from 'buyer' then
    raise exception 'There is no cancellation to answer';
  end if;
  if p_agree then
    update public.market_orders set status = 'cancelled', cancel_requested_by = null, updated_at = now() where id = o.id returning * into o;
    perform public._market_refund_buyer(o, o.amount, 'Cancellation accepted',
      'The seller agreed to cancel "' || o.title || '". ' || public._naira(o.amount) || ' is back in your wallet.');
  else
    update public.market_orders set cancel_requested_by = null, updated_at = now() where id = o.id returning * into o;
    perform public.notify_user(o.buyer_id, 'Seller declined the cancellation',
      'You can still complete the order or open a dispute for CampusOS to review.', '/market-orders');
  end if;
  return o;
end;
$$;

-- The trigger already tells the seller; this now says so when there was nothing to withdraw.
create or replace function public.market_withdraw_cancel(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.market_orders set cancel_requested_by = null, cancel_note = null, updated_at = now()
  where id = p_order and buyer_id = auth.uid() and cancel_requested_by = 'buyer' and status = 'accepted';
  if not found then
    raise exception 'There is no cancel request to withdraw';
  end if;
end;
$$;

create or replace function public.market_open_dispute(p_order uuid, p_reason text, p_photo text default null)
returns public.market_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.market_orders;
  by_buyer boolean;
  staff uuid;
begin
  select * into o from public.market_orders where id = p_order for update;
  if not found then
    raise exception 'Order not found';
  end if;
  by_buyer := o.buyer_id = auth.uid();
  if not (by_buyer or public._market_is_seller(o)) then
    raise exception 'Not allowed';
  end if;
  if o.status not in ('accepted', 'seller_confirmed') then
    raise exception 'A dispute can only be opened while the order is open';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Explain what went wrong (at least 10 characters)';
  end if;
  if p_photo is not null and p_photo not like o.id::text || '/' || auth.uid()::text || '/%' then
    raise exception 'Invalid photo';
  end if;
  update public.market_orders
  set status = 'disputed', dispute_reason = left(trim(p_reason), 1000), dispute_opened_by = auth.uid(), dispute_opened_at = now(),
      release_at = null, cancel_requested_by = null,
      buyer_photo = case when by_buyer and p_photo is not null then p_photo else buyer_photo end,
      seller_photo = case when not by_buyer and p_photo is not null then p_photo else seller_photo end,
      updated_at = now()
  where id = o.id returning * into o;
  if by_buyer then
    perform public._market_notify_seller(o, 'A dispute was opened', 'The buyer opened a dispute on "' || o.title || '". CampusOS will review it.');
  else
    perform public.notify_user(o.buyer_id, 'A dispute was opened', 'The seller opened a dispute on "' || o.title || '". CampusOS will review it.', '/market-orders');
  end if;

  perform set_config('campusos.app_audience', 'business', true);
  for staff in
    select distinct r.user_id from public.user_roles r where r.role::text in ('admin', 'moderator')
  loop
    perform public.notify_user(staff, 'New marketplace dispute',
      '"' || o.title || '" · ' || public._naira(o.amount) || ' · opened by the ' || case when by_buyer then 'buyer' else 'seller' end || '.',
      '/admin/disputes');
  end loop;
  perform set_config('campusos.app_audience', '', true);
  return o;
end;
$$;

create or replace function public.market_staff_rule(p_order uuid, p_ruling text, p_seller_amount numeric default null, p_note text default null)
returns public.market_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.market_orders;
  seller_gross numeric;
  buyer_share numeric;
  msg text := coalesce(left(nullif(trim(p_note), ''), 140), 'CampusOS reviewed the evidence and made a decision.');
begin
  if not public.is_staff() then
    raise exception 'Staff only';
  end if;
  select * into o from public.market_orders where id = p_order for update;
  if not found or o.status <> 'disputed' then
    raise exception 'This order is not in dispute';
  end if;
  if p_ruling = 'release' then
    seller_gross := o.amount;
  elsif p_ruling = 'refund' then
    seller_gross := 0;
  elsif p_ruling = 'split' then
    if p_seller_amount is null or p_seller_amount <= 0 or p_seller_amount >= o.amount then
      raise exception 'For a split, the seller share must be between 0 and the full amount';
    end if;
    seller_gross := round(p_seller_amount, 2);
  else
    raise exception 'Unknown ruling';
  end if;
  buyer_share := o.amount - seller_gross;
  update public.market_orders
  set status = 'resolved', ruling = p_ruling, ruling_note = left(nullif(trim(p_note), ''), 500), ruled_by = auth.uid(), ruled_at = now(),
      seller_amount = seller_gross, completed_at = now(), updated_at = now()
  where id = o.id returning * into o;
  perform public._market_credit_seller(o, seller_gross);
  if buyer_share > 0 then
    perform public._market_refund_buyer(o, buyer_share, 'Dispute decided', msg || ' ' || public._naira(buyer_share) || ' was refunded to your wallet.');
  else
    perform public.notify_user(o.buyer_id, 'Dispute decided', msg, '/market-orders');
  end if;
  perform public._market_notify_seller(o, 'Dispute decided',
    msg || case when seller_gross > 0 then ' You receive ' || public._naira(seller_gross) || ' before commission.' else ' The buyer was refunded in full.' end);
  return o;
end;
$$;

create or replace function public.market_sweep()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.market_orders;
  n integer := 0;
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
  return n;
end;
$$;

-- Same rounding as my_pending_earnings / business_pending so the two numbers always match.
create or replace function public.my_seller_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  avail numeric;
  hold numeric;
  sold integer;
  is_seller boolean;
  acc record;
  wallet_bal numeric;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select coalesce(sum(amount), 0) into avail from public.user_entries where user_id = me;
  select coalesce(sum(amount - round(amount * commission_pct / 100, 2)), 0) into hold
    from public.market_orders
   where seller_user_id = me and seller_business_id is null
     and status in ('awaiting_seller', 'accepted', 'seller_confirmed', 'disputed');
  select count(*) into sold from public.market_orders
   where seller_user_id = me and seller_business_id is null and status in ('completed', 'resolved');
  is_seller := sold > 0 or hold > 0 or avail <> 0
    or exists (select 1 from public.marketplace_listings where seller_user_id = me and business_id is null)
    or exists (select 1 from public.user_entries where user_id = me);
  select account_name, bank_name, account_number into acc from public.user_payout_accounts where user_id = me and is_verified;
  select coalesce(balance, 0) into wallet_bal from public.wallets where user_id = me;
  return jsonb_build_object(
    'is_seller', is_seller,
    'available', avail,
    'on_hold', hold,
    'sold', sold,
    'minimum', public.setting_num('payout_min', 5000),
    'move_minimum', public.setting_num('earnings_to_wallet_min', 100),
    'withdrawal_open', exists (select 1 from public.payouts where user_id = me and status in ('requested', 'processing')),
    'bank', case when acc.account_number is null then null
                 else jsonb_build_object('name', acc.account_name, 'bank', acc.bank_name, 'last4', right(acc.account_number, 4)) end,
    'wallet_balance', coalesce(wallet_bal, 0),
    'wallet_cap', public.setting_num('wallet_cap', 200000)
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Payment requests
-- ---------------------------------------------------------------------------------------------------------

create or replace function public.create_payment_request(p_business uuid, p_email text, p_kind text, p_title text, p_amount numeric, p_due date default null, p_tenancy uuid default null)
returns public.payment_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  biz public.business_profiles;
  student uuid;
  t public.tenancies;
  r public.payment_requests;
begin
  select * into biz from public.business_profiles where id = p_business;
  if not found or not public.can_manage_business(p_business) then
    raise exception 'Not allowed';
  end if;
  if biz.business_type not in ('housing_provider', 'campus_service') then
    raise exception 'Payment requests are for housing providers and service providers';
  end if;
  if p_kind is null or p_kind not in ('rent', 'deposit', 'agent_fee', 'agreement_fee', 'service_fee', 'other') then
    raise exception 'Choose what the payment is for';
  end if;
  if biz.business_type = 'campus_service' and p_kind not in ('service_fee', 'other') then
    raise exception 'Service providers can request a service fee or another payment';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > public.setting_num('wallet_cap', 200000) then
    raise exception 'Enter an amount up to %', public._naira(public.setting_num('wallet_cap', 200000));
  end if;
  if length(trim(coalesce(p_title, ''))) < 3 then
    raise exception 'Add a short description';
  end if;
  if p_due is not null and p_due < (now() at time zone 'Africa/Lagos')::date then
    raise exception 'The due date cannot be in the past';
  end if;
  if p_tenancy is not null then
    select * into t from public.tenancies where id = p_tenancy and business_id = p_business;
    if not found then
      raise exception 'Tenancy not found';
    end if;
    student := t.student_id;
  else
    select id into student from auth.users where lower(email) = lower(trim(coalesce(p_email, '')));
    if student is null then
      raise exception 'No CampusOS account uses that email. Ask the student to sign up first.';
    end if;
  end if;
  if student = biz.owner_user_id or student = auth.uid()
     or exists (select 1 from public.business_members m where m.business_id = p_business and m.user_id = student) then
    raise exception 'You cannot request a payment from your own team';
  end if;
  insert into public.payment_requests (business_id, student_id, tenancy_id, kind, title, amount, due_on, created_by)
  values (p_business, student, p_tenancy, p_kind, left(trim(p_title), 120), round(p_amount, 2), p_due, auth.uid())
  returning * into r;
  perform public.notify_user(student, 'Payment request from ' || biz.display_name,
    trim(p_title) || ' · ' || public._naira(r.amount) || '. Pay from your wallet.', '/payments');
  return r;
end;
$$;

create or replace function public.decline_payment_request(p_request uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.payment_requests;
  what text;
begin
  select * into r from public.payment_requests where id = p_request and student_id = auth.uid() for update;
  if not found then
    raise exception 'Payment request not found';
  end if;
  what := case when r.inspection_id is not null then 'offer' else 'request' end;
  if r.status <> 'pending' then
    raise exception 'This % is already %', what, r.status;
  end if;
  update public.payment_requests set status = 'declined' where id = r.id;
  if r.unit_id is not null then
    perform public._release_offer_unit(r.unit_id);
  end if;
  if r.inspection_id is not null then
    perform public.notify_business_team(r.business_id, 'Offer declined', 'The student chose not to take "' || r.title || '".', '/listings/inspections');
  else
    perform public.notify_business_team(r.business_id, 'Payment request declined', 'The student declined "' || r.title || '".', '/requests');
  end if;
end;
$$;

create or replace function public.refund_payment_request(p_request uuid)
returns public.payment_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.payment_requests;
  e public.wallet_entries;
begin
  select * into r from public.payment_requests where id = p_request for update;
  if not found then
    raise exception 'Request not found';
  end if;
  if not exists (select 1 from public.business_profiles b where b.id = r.business_id and b.owner_user_id = auth.uid()) then
    raise exception 'Only the owner can refund';
  end if;
  if r.status <> 'paid' then
    raise exception 'Only paid requests can be refunded';
  end if;
  insert into public.business_entries (business_id, kind, amount, reference, note)
  values (r.business_id, 'refund', -r.amount, 'preq_refund_' || r.id, 'Refund: ' || r.title)
  on conflict (reference) do nothing;
  if r.commission > 0 then
    insert into public.business_entries (business_id, kind, amount, reference, note)
    values (r.business_id, 'commission', r.commission, 'preq_refund_comm_' || r.id, 'Commission returned')
    on conflict (reference) do nothing;
  end if;
  e := public.wallet_apply(r.student_id, r.amount, 'refund', 'payment_request', 'payment_request', r.id, 'preq_refund_' || r.id, 'Refund: ' || r.title);
  update public.payment_requests set status = 'refunded' where id = r.id returning * into r;
  perform public.notify_user(r.student_id, 'Refunded to your wallet',
    public._naira(r.amount) || ' for "' || r.title || '" is back in your wallet.',
    '/receipt?kind=tx&id=w_' || e.id);
  return r;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Food refund requests
-- ---------------------------------------------------------------------------------------------------------

create or replace function public.request_refund(p_order uuid, p_reason text)
returns public.refunds
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.food_orders;
  r public.refunds;
begin
  select * into o from public.food_orders where id = p_order and student_id = auth.uid() for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if o.payment_status = 'refund_requested' then
    raise exception 'You already asked for a refund on this order';
  end if;
  if o.payment_status <> 'paid' then
    raise exception 'Only paid orders can be refunded';
  end if;
  if exists (select 1 from public.refunds x where x.order_id = o.id and x.status in ('requested', 'approved', 'processed')) then
    raise exception 'You already asked for a refund on this order';
  end if;
  insert into public.refunds (order_id, business_id, student_id, amount, reason)
  values (o.id, o.business_id, o.student_id, o.total, nullif(trim(p_reason), ''))
  returning * into r;
  update public.food_orders set payment_status = 'refund_requested' where id = o.id;
  perform public._notify_business_money(o.business_id, 'Refund requested',
    public._naira(o.total) || coalesce(' · ' || nullif(trim(p_reason), ''), '') || '. Approve or decline it in Payouts.', '/payouts',
    public._naira(o.total) || coalesce(' · ' || nullif(trim(p_reason), ''), '') || '. The owner will decide on the refund.', '/listings/orders');
  return r;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Notification triggers
-- ---------------------------------------------------------------------------------------------------------

create or replace function public.notify_order_paid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._notify_business_money(new.business_id,
    'Order paid · ' || public._naira(new.amount),
    'Added to your balance.', '/payouts');
  return new;
end;
$$;

create or replace function public.notify_wallet_debit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  amt text := public._naira(abs(new.amount));
  bal text := public._naira(coalesce(new.balance_after, 0));
begin
  perform public.notify_user(
    new.user_id,
    case when new.kind = 'escrow_hold' then 'Held for a purchase · ' || amt
         when new.kind = 'p2p_out' then 'Transfer sent · ' || amt
         else 'Wallet debit · ' || amt end,
    coalesce(nullif(trim(new.note), ''), nullif(trim(new.purpose), ''), 'Payment') || ' · Balance ' || bal,
    '/receipt?kind=tx&id=w_' || new.id);
  return new;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Boosts
-- ---------------------------------------------------------------------------------------------------------

create or replace function public.activate_boost(p_boost uuid, p_reference text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.listing_boosts;
  base timestamptz;
begin
  select * into b from public.listing_boosts where id = p_boost for update;
  -- A boost cancelled while its card payment was still going through is still activated once paid.
  if b.id is null or b.status not in ('pending', 'cancelled') then
    return;
  end if;
  if b.status = 'cancelled' and p_reference is null then
    return;
  end if;
  select greatest(now(), coalesce(max(x.ends_at), now())) into base
    from public.listing_boosts x
   where x.entity_type = b.entity_type and x.entity_id = b.entity_id and x.status = 'active' and x.ends_at > now() and x.id <> b.id;
  update public.listing_boosts
    set status = 'active', starts_at = now(), ends_at = base + make_interval(days => b.days),
        payment_reference = coalesce(p_reference, payment_reference)
    where id = p_boost;
  perform public.notify_business_team(b.business_id, 'Your listing is now featured',
    'It will be pinned until ' || to_char((base + make_interval(days => b.days)) at time zone 'Africa/Lagos', 'FMDD Mon') || '.', '/boosts');
end;
$$;

revoke all on function public.activate_boost(uuid, text) from public, anon, authenticated;
