-- Wallet history: show streak money coming into the wallet (moves and purchase top-ups).
-- Earnings moves (transfer_in / purpose earnings) stay hidden here; they show on the earnings side.
create or replace function public.my_transactions(p_type text default 'all'::text, p_from timestamp with time zone default null::timestamp with time zone, p_to timestamp with time zone default null::timestamp with time zone, p_limit integer default 30, p_offset integer default 0)
returns table(tx_id text, tx_at timestamp with time zone, tx_type text, title text, subtitle text, amount numeric, status text, source text)
language sql
stable security definer
set search_path to 'public'
as $function$
  with ledger as (
    select
      'w_' || e.id::text as tx_id,
      e.created_at as tx_at,
      case e.kind
        when 'topup' then 'funding'
        when 'transfer_in' then 'funding'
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
        when 'transfer_in' then 'From streak'
        when 'spend' then 'Paid from wallet'
        when 'subscription' then 'Subscription'
        when 'escrow_hold' then 'Held until handover'
        when 'refund' then 'Back to wallet'
        when 'p2p_out' then 'Sent from wallet'
        when 'p2p_in' then 'Received in wallet'
        else 'Wallet'
      end || coalesce(' · Balance ₦' || to_char(e.balance_after, 'FM999,999,990.00'), '') as subtitle,
      e.amount as amount,
      null::text as status,
      'wallet'::text as source
    from public.wallet_entries e
    where e.user_id = auth.uid() and (e.kind <> 'transfer_in' or e.purpose = 'streak')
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
