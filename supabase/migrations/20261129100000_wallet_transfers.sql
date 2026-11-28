-- Wallet account numbers and student-to-student transfers ("OS Wallet").
-- Money never leaves CampusOS: a transfer debits one wallet and credits another in one transaction.

alter table public.wallet_entries drop constraint if exists wallet_entries_kind_check;
alter table public.wallet_entries add constraint wallet_entries_kind_check check (kind = any (array[
  'topup', 'spend', 'refund', 'adjust', 'reversal', 'subscription', 'escrow_hold', 'escrow_release',
  'transfer_in', 'p2p_out', 'p2p_in'
]));

create table if not exists public.wallet_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  account_number text not null unique check (account_number ~ '^[1-9][0-9]{9}$'),
  created_at timestamptz not null default now()
);
alter table public.wallet_accounts enable row level security;
drop policy if exists "Read own wallet account" on public.wallet_accounts;
create policy "Read own wallet account" on public.wallet_accounts for select using (user_id = auth.uid() or public.is_staff());
revoke all on public.wallet_accounts from anon, authenticated;
grant select on public.wallet_accounts to authenticated;
grant all on public.wallet_accounts to service_role;

create table if not exists public.wallet_transfers (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id),
  recipient_id uuid not null references public.profiles(id),
  sender_account text not null,
  recipient_account text not null,
  amount numeric(12,2) not null check (amount > 0),
  note text check (note is null or char_length(note) <= 120),
  reference text not null unique,
  status text not null default 'success' check (status in ('success', 'reversed')),
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);
create index if not exists wallet_transfers_sender_idx on public.wallet_transfers (sender_id, created_at desc);
create index if not exists wallet_transfers_recipient_idx on public.wallet_transfers (recipient_id, created_at desc);
alter table public.wallet_transfers enable row level security;
drop policy if exists "Staff read transfers" on public.wallet_transfers;
create policy "Staff read transfers" on public.wallet_transfers for select using (public.is_staff());
revoke all on public.wallet_transfers from anon, authenticated;
grant select on public.wallet_transfers to authenticated;
grant all on public.wallet_transfers to service_role;

create table if not exists public.wallet_account_lookups (
  id bigserial primary key,
  user_id uuid not null,
  account_number text not null,
  at timestamptz not null default now()
);
create index if not exists wallet_account_lookups_user_idx on public.wallet_account_lookups (user_id, at desc);
alter table public.wallet_account_lookups enable row level security;
revoke all on public.wallet_account_lookups from anon, authenticated;
grant all on public.wallet_account_lookups to service_role;

create or replace function public._is_verified_student(p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.student_verifications v where v.user_id = p_user and v.status = 'approved');
$$;
revoke all on function public._is_verified_student(uuid) from public, anon, authenticated;

create or replace function public._wallet_holder_name(p_user uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select upper(coalesce(
    nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
    nullif(trim(p.full_name), ''),
    nullif(trim(p.preferred_name), ''),
    'CampusOS student'))
  from public.profiles p where p.id = p_user;
$$;
revoke all on function public._wallet_holder_name(uuid) from public, anon, authenticated;

create or replace function public.my_wallet_account()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  acc text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select account_number into acc from public.wallet_accounts where user_id = me;
  return jsonb_build_object(
    'verified', public._is_verified_student(me),
    'account_number', acc,
    'account_name', public._wallet_holder_name(me),
    'bank_name', 'OS Wallet',
    'min', public.setting_num('p2p_min', 50),
    'max', public.setting_num('p2p_max', 100000),
    'daily_max', public.setting_num('p2p_daily_max', 200000),
    'sent_today', coalesce((select sum(amount) from public.wallet_transfers
                             where sender_id = me and created_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'), 0)
  );
end;
$$;

create or replace function public.wallet_generate_account()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  acc text;
  tries int := 0;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not public._is_verified_student(me) then
    raise exception 'Verify your student ID first to get an account number.';
  end if;
  select account_number into acc from public.wallet_accounts where user_id = me;
  if acc is null then
    loop
      tries := tries + 1;
      acc := (floor(random() * 9 + 1))::int::text || lpad((floor(random() * 1000000000))::bigint::text, 9, '0');
      begin
        insert into public.wallet_accounts (user_id, account_number) values (me, acc);
        exit;
      exception when unique_violation then
        select account_number into acc from public.wallet_accounts where user_id = me;
        exit when acc is not null;
        if tries > 20 then raise exception 'Could not create an account number. Try again.'; end if;
      end;
    end loop;
  end if;
  insert into public.wallets (user_id) values (me) on conflict (user_id) do nothing;
  return jsonb_build_object('account_number', acc, 'account_name', public._wallet_holder_name(me), 'bank_name', 'OS Wallet');
end;
$$;

create or replace function public.wallet_lookup_account(p_account text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  acc text := regexp_replace(coalesce(p_account, ''), '\D', '', 'g');
  owner uuid;
  w public.wallets;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if length(acc) <> 10 then raise exception 'Enter the 10-digit OS Wallet account number.'; end if;
  if (select count(*) from public.wallet_account_lookups where user_id = me and at > now() - interval '1 hour') >= 40 then
    raise exception 'Too many account checks. Try again in a little while.';
  end if;
  insert into public.wallet_account_lookups (user_id, account_number) values (me, acc);
  select user_id into owner from public.wallet_accounts where account_number = acc;
  if owner is null then raise exception 'No OS Wallet account has this number. Check it and try again.'; end if;
  if owner = me then raise exception 'This is your own account number.'; end if;
  select * into w from public.wallets where user_id = owner;
  if found and w.status <> 'active' then raise exception 'This account cannot receive money right now.'; end if;
  return jsonb_build_object('account_number', acc, 'account_name', public._wallet_holder_name(owner), 'bank_name', 'OS Wallet');
end;
$$;

create or replace function public.wallet_transfer(p_account text, p_amount numeric, p_note text default null, p_client_ref text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  acc text := regexp_replace(coalesce(p_account, ''), '\D', '', 'g');
  amt numeric := round(coalesce(p_amount, 0), 2);
  my_acc text;
  owner uuid;
  t public.wallet_transfers;
  e_out public.wallet_entries;
  e_in public.wallet_entries;
  me_name text;
  to_name text;
  note text := nullif(trim(coalesce(p_note, '')), '');
  ref text := 'p2p_' || coalesce(nullif(regexp_replace(coalesce(p_client_ref, ''), '[^A-Za-z0-9_-]', '', 'g'), ''), replace(gen_random_uuid()::text, '-', ''));
  sent_today numeric;
  cap numeric := public.setting_num('wallet_cap', 200000);
  rw public.wallets;
  sw public.wallets;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not public.setting_bool('wallet_enabled', true) then raise exception 'The wallet is not available right now'; end if;

  select * into t from public.wallet_transfers where reference = ref;
  if found then
    if t.sender_id <> me then raise exception 'Not allowed'; end if;
    select * into e_out from public.wallet_entries where reference = ref || '_out';
    return jsonb_build_object('id', t.id, 'reference', t.reference, 'amount', t.amount, 'balance_after', e_out.balance_after,
      'entry_id', e_out.id, 'account_number', t.recipient_account, 'account_name', public._wallet_holder_name(t.recipient_id),
      'created_at', t.created_at, 'duplicate', true);
  end if;

  if not public._is_verified_student(me) then raise exception 'Verify your student ID first to send money.'; end if;
  select account_number into my_acc from public.wallet_accounts where user_id = me;
  if my_acc is null then raise exception 'Generate your account number first.'; end if;
  if length(acc) <> 10 then raise exception 'Enter the 10-digit OS Wallet account number.'; end if;
  select user_id into owner from public.wallet_accounts where account_number = acc;
  if owner is null then raise exception 'No OS Wallet account has this number.'; end if;
  if owner = me then raise exception 'You cannot send money to yourself.'; end if;
  if note is not null and char_length(note) > 120 then note := left(note, 120); end if;

  if amt < public.setting_num('p2p_min', 50) then
    raise exception 'The smallest transfer is ?%', public.setting_num('p2p_min', 50);
  end if;
  if amt > public.setting_num('p2p_max', 100000) then
    raise exception 'The largest single transfer is ?%', public.setting_num('p2p_max', 100000);
  end if;

  -- Lock both wallets in a fixed order so two people sending to each other can't deadlock.
  insert into public.wallets (user_id) values (me) on conflict (user_id) do nothing;
  insert into public.wallets (user_id) values (owner) on conflict (user_id) do nothing;
  perform 1 from public.wallets where user_id in (me, owner) order by user_id for update;
  select * into sw from public.wallets where user_id = me;
  select * into rw from public.wallets where user_id = owner;
  if sw.status <> 'active' then raise exception 'Your wallet is on hold. Contact support.'; end if;
  if rw.status <> 'active' then raise exception 'This account cannot receive money right now.'; end if;
  if sw.balance < amt then raise exception 'Not enough wallet balance'; end if;
  if rw.balance + amt > cap then raise exception 'The receiver''s wallet is full. Send a smaller amount.'; end if;

  select coalesce(sum(amount), 0) into sent_today from public.wallet_transfers
   where sender_id = me and created_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  if sent_today + amt > public.setting_num('p2p_daily_max', 200000) then
    raise exception 'This goes over your daily transfer limit of ?%', public.setting_num('p2p_daily_max', 200000);
  end if;

  me_name := public._wallet_holder_name(me);
  to_name := public._wallet_holder_name(owner);

  insert into public.wallet_transfers (sender_id, recipient_id, sender_account, recipient_account, amount, note, reference)
  values (me, owner, my_acc, acc, amt, note, ref) returning * into t;

  e_out := public.wallet_apply(me, -amt, 'p2p_out', 'transfer', 'wallet_transfer', t.id, ref || '_out', 'Transfer to ' || initcap(lower(to_name)));
  e_in := public.wallet_apply(owner, amt, 'p2p_in', 'transfer', 'wallet_transfer', t.id, ref || '_in', 'Transfer from ' || initcap(lower(me_name)));

  perform public.notify_user(owner,
    'Money received � ?' || to_char(amt, 'FM999,999,990.00'),
    initcap(lower(me_name)) || ' sent you money' || coalesce(' � "' || note || '"', '') || ' � Balance ?' || to_char(e_in.balance_after, 'FM999,999,990.00'),
    '/receipt?kind=tx&id=w_' || e_in.id);

  return jsonb_build_object('id', t.id, 'reference', t.reference, 'amount', amt, 'balance_after', e_out.balance_after,
    'entry_id', e_out.id, 'account_number', acc, 'account_name', to_name, 'created_at', t.created_at, 'duplicate', false);
end;
$$;

create or replace function public.wallet_recent_recipients()
returns table (account_number text, account_name text, last_sent timestamptz)
language sql stable security definer set search_path = public
as $$
  select x.recipient_account, public._wallet_holder_name(x.recipient_id), x.last_sent
  from (
    select recipient_account, recipient_id, max(created_at) as last_sent
    from public.wallet_transfers where sender_id = auth.uid()
    group by recipient_account, recipient_id
  ) x
  order by x.last_sent desc
  limit 8;
$$;

-- Everything a receipt needs about one wallet entry, including what it refers to.
create or replace function public.wallet_entry_detail(p_entry uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  e public.wallet_entries;
  t public.wallet_transfers;
  origin jsonb := null;
  r record;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into e from public.wallet_entries where id = p_entry and user_id = me;
  if not found then return null; end if;

  if e.ref_type = 'wallet_transfer' then
    select * into t from public.wallet_transfers where id = e.ref_id;
    if found then
      origin := jsonb_build_object(
        'type', 'transfer',
        'direction', case when t.sender_id = me then 'out' else 'in' end,
        'counterpart_name', public._wallet_holder_name(case when t.sender_id = me then t.recipient_id else t.sender_id end),
        'counterpart_account', case when t.sender_id = me then t.recipient_account else t.sender_account end,
        'my_account', case when t.sender_id = me then t.sender_account else t.recipient_account end,
        'note', t.note, 'reference', t.reference, 'status', t.status);
    end if;
  elsif e.ref_type = 'food_order' then
    select o.receipt_no, o.total, o.created_at, o.status, b.display_name,
           (select rf.reason from public.refunds rf where rf.order_id = o.id and rf.status in ('approved', 'processed') order by rf.decided_at desc nulls last limit 1) as reason
      into r from public.food_orders o left join public.business_profiles b on b.id = o.business_id where o.id = e.ref_id;
    if found then
      origin := jsonb_build_object('type', 'food', 'id', e.ref_id, 'title', 'Order at ' || coalesce(r.display_name, 'the kitchen'),
        'business', r.display_name, 'ref_no', r.receipt_no, 'original_amount', r.total, 'original_at', r.created_at,
        'order_status', r.status, 'reason', coalesce(r.reason, case when e.kind = 'refund' and r.status in ('declined', 'cancelled', 'expired') then 'Order ' || r.status end));
    end if;
  elsif e.ref_type = 'market_order' then
    select m.title, m.amount, m.created_at, m.status, m.ruling_note into r from public.market_orders m where m.id = e.ref_id;
    if found then
      origin := jsonb_build_object('type', 'market', 'id', e.ref_id, 'title', r.title, 'ref_no', 'MK-' || upper(left(replace(e.ref_id::text, '-', ''), 8)),
        'original_amount', r.amount, 'original_at', r.created_at, 'order_status', r.status, 'reason', r.ruling_note);
    end if;
  elsif e.ref_type = 'payment_request' then
    select q.title, q.amount, q.created_at, q.paid_at, q.status, b.display_name into r
      from public.payment_requests q left join public.business_profiles b on b.id = q.business_id where q.id = e.ref_id;
    if found then
      origin := jsonb_build_object('type', 'request', 'id', e.ref_id, 'title', r.title, 'business', r.display_name,
        'ref_no', 'RQ-' || upper(left(replace(e.ref_id::text, '-', ''), 8)), 'original_amount', r.amount, 'original_at', coalesce(r.paid_at, r.created_at), 'order_status', r.status);
    end if;
  elsif e.ref_type = 'room' then
    select ro.title, b.display_name,
           (select p.refund_reason from public.room_payments p where e.reference = 'room_refund_' || p.id::text) as reason,
           (select p.amount from public.room_payments p where e.reference = 'room_refund_' || p.id::text) as paid,
           (select p.created_at from public.room_payments p where e.reference = 'room_refund_' || p.id::text) as paid_at
      into r from public.rooms ro left join public.business_profiles b on b.id = ro.business_id where ro.id = e.ref_id;
    if found then
      origin := jsonb_build_object('type', 'room', 'id', e.ref_id, 'title', r.title, 'business', r.display_name,
        'original_amount', r.paid, 'original_at', r.paid_at, 'reason', r.reason);
    end if;
  end if;

  return jsonb_build_object(
    'id', e.id, 'kind', e.kind, 'amount', e.amount, 'balance_after', e.balance_after, 'purpose', e.purpose,
    'ref_type', e.ref_type, 'ref_id', e.ref_id, 'reference', e.reference, 'note', e.note, 'created_at', e.created_at,
    'origin', origin);
end;
$$;

-- Wallet balance right after the latest movement for a given order/request, for receipts.
create or replace function public.my_balance_after(p_ref_type text, p_ref_id uuid)
returns numeric
language sql stable security definer set search_path = public
as $$
  select e.balance_after from public.wallet_entries e
  where e.user_id = auth.uid() and e.ref_type = p_ref_type and e.ref_id = p_ref_id and e.kind <> 'refund'
  order by e.created_at asc limit 1;
$$;

create or replace function public.my_transactions(p_type text default 'all', p_from timestamptz default null, p_to timestamptz default null, p_limit integer default 30, p_offset integer default 0)
returns table(tx_id text, tx_at timestamptz, tx_type text, title text, subtitle text, amount numeric, status text, source text)
language sql stable security definer set search_path = public
as $function$
  with ledger as (
    select
      'w_' || e.id::text as tx_id,
      e.created_at as tx_at,
      case e.kind
        when 'topup' then 'funding'
        when 'spend' then 'purchase'
        when 'escrow_hold' then 'purchase'
        when 'subscription' then 'purchase'
        when 'refund' then 'refund'
        when 'p2p_out' then 'transfer'
        when 'p2p_in' then 'transfer'
        else 'other'
      end as tx_type,
      coalesce(e.note, case e.kind when 'topup' then 'Card top-up' when 'spend' then 'Payment' when 'subscription' then 'CampusOS Premium' when 'escrow_hold' then 'Held for purchase' when 'refund' then 'Refund' when 'p2p_out' then 'Transfer sent' when 'p2p_in' then 'Transfer received' else 'Adjustment' end) as title,
      case e.kind
        when 'topup' then 'Added to wallet'
        when 'spend' then 'Paid from wallet'
        when 'subscription' then 'Subscription'
        when 'escrow_hold' then 'Held until handover'
        when 'refund' then 'Back to wallet'
        when 'p2p_out' then 'Sent from wallet'
        when 'p2p_in' then 'Received in wallet'
        else 'Wallet'
      end || coalesce(' � Balance ?' || to_char(e.balance_after, 'FM999,999,990.00'), '') as subtitle,
      e.amount as amount,
      null::text as status,
      'wallet'::text as source
    from public.wallet_entries e
    where e.user_id = auth.uid() and e.kind <> 'transfer_in'
    union all
    select
      'u_' || u.id::text,
      u.created_at,
      case u.kind
        when 'sale' then 'sale'
        when 'commission' then 'sale'
        when 'refund' then 'refund'
        when 'payout' then 'withdrawal'
        when 'payout_reversal' then 'withdrawal'
        when 'to_wallet' then 'withdrawal'
        else 'other'
      end,
      coalesce(u.note, case u.kind when 'sale' then 'Sale' when 'commission' then 'CampusOS fee' when 'payout' then 'Withdrawal' else 'Earnings' end),
      case u.kind
        when 'sale' then 'Marketplace sale'
        when 'commission' then 'Marketplace fee'
        when 'refund' then 'Sale refunded'
        when 'payout' then 'To your bank'
        when 'payout_reversal' then 'Returned to earnings'
        when 'to_wallet' then 'To your wallet'
        else 'Earnings'
      end,
      u.amount,
      case when u.kind = 'payout' then case p.status when 'paid' then 'paid' when 'failed' then 'failed' else 'pending' end end,
      'earnings'
    from public.user_entries u
    left join public.payouts p on u.kind = 'payout' and p.id = u.ref_id
    where u.user_id = auth.uid()
  )
  select l.tx_id, l.tx_at, l.tx_type, l.title, l.subtitle, l.amount, l.status, l.source
  from ledger l
  where (p_type is null or p_type = 'all' or l.tx_type = p_type)
    and (p_from is null or l.tx_at >= p_from)
    and (p_to is null or l.tx_at < p_to)
  order by l.tx_at desc, l.tx_id
  limit least(greatest(coalesce(p_limit, 30), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$function$;

-- Debit alerts read better for transfers.
create or replace function public.notify_wallet_debit()
returns trigger
language plpgsql security definer set search_path = public
as $function$
declare
  amt text := '?' || to_char(abs(new.amount), 'FM999,999,999,990.00');
  bal text := '?' || to_char(coalesce(new.balance_after, 0), 'FM999,999,999,990.00');
begin
  perform public.notify_user(
    new.user_id,
    case when new.kind = 'escrow_hold' then 'Held for a purchase � ' || amt
         when new.kind = 'p2p_out' then 'Transfer sent � ' || amt
         else 'Wallet debit � ' || amt end,
    coalesce(nullif(trim(new.note), ''), nullif(trim(new.purpose), ''), 'Payment') || ' � Balance ' || bal,
    case when new.kind = 'p2p_out' then '/receipt?kind=tx&id=w_' || new.id else '/wallet' end);
  return new;
end;
$function$;

revoke all on function public.my_wallet_account() from public, anon;
revoke all on function public.wallet_generate_account() from public, anon;
revoke all on function public.wallet_lookup_account(text) from public, anon;
revoke all on function public.wallet_transfer(text, numeric, text, text) from public, anon;
revoke all on function public.wallet_recent_recipients() from public, anon;
revoke all on function public.wallet_entry_detail(uuid) from public, anon;
revoke all on function public.my_balance_after(text, uuid) from public, anon;
grant execute on function public.my_wallet_account() to authenticated, service_role;
grant execute on function public.wallet_generate_account() to authenticated, service_role;
grant execute on function public.wallet_lookup_account(text) to authenticated, service_role;
grant execute on function public.wallet_transfer(text, numeric, text, text) to authenticated, service_role;
grant execute on function public.wallet_recent_recipients() to authenticated, service_role;
grant execute on function public.wallet_entry_detail(uuid) to authenticated, service_role;
grant execute on function public.my_balance_after(text, uuid) to authenticated, service_role;

-- Marketplace: the buyer's code completes the order, like a food delivery code.
create or replace function public.market_seller_confirm(p_order uuid, p_code text, p_photo text default null)
returns market_orders
language plpgsql security definer set search_path = public
as $function$
declare
  o public.market_orders;
begin
  select * into o from public.market_orders where id = p_order for update;
  if not found or not public._market_is_seller(o) then
    raise exception 'Not allowed';
  end if;
  if o.status not in ('accepted', 'seller_confirmed') then
    raise exception 'This order is not waiting for handover';
  end if;
  if trim(coalesce(p_code, '')) <> o.handover_code then
    raise exception 'That code is not right. Ask the buyer for the 6-digit code in their app.';
  end if;
  if p_photo is not null and p_photo not like o.id::text || '/' || auth.uid()::text || '/%' then
    raise exception 'That photo does not belong to this order';
  end if;

  update public.market_orders
  set status = 'seller_confirmed', seller_photo = coalesce(p_photo, seller_photo), cancel_requested_by = null, updated_at = now()
  where id = o.id returning * into o;

  o := public._market_release(o);
  perform public.notify_user(o.buyer_id, 'Order completed', '"' || o.title || '" was handed over with your code. Enjoy!', '/market-orders');
  return o;
end;
$function$;
