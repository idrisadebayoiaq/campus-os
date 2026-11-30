-- Purchases use wallet_debit_with_streak (wallet first, streak money for the shortfall).
-- Each function has exactly one debit call; only the function name changes.
-- wallet_transfer (person to person) keeps wallet_apply on purpose.
do $$
declare
  f text;
  def text;
  n int;
begin
  foreach f in array array[
    'place_food_order', 'market_place_order', 'pay_payment_request', 'subscribe_premium',
    'room_join', 'room_renew_due', 'renew_subscriptions'
  ] loop
    select pg_get_functiondef(p.oid) into strict def
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    if position('public.wallet_debit_with_streak(' in def) > 0 then
      continue;
    end if;
    n := (length(def) - length(replace(def, 'public.wallet_apply(', ''))) / length('public.wallet_apply(');
    if n <> 1 then
      raise exception '% has % wallet_apply calls, expected 1', f, n;
    end if;
    execute replace(def, 'public.wallet_apply(', 'public.wallet_debit_with_streak(');
  end loop;
end;
$$;
