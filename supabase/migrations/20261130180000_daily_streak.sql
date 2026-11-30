-- Daily streak rewards: ₦1 on days 1-6, ₦5 on day 7, paid out of platform funds.
-- Streak money sits in streak_state.streak_balance until it is moved to the wallet
-- (capped per day) or used automatically to cover a purchase shortfall.

-- Platform's own money. Negative amounts are money the platform paid out.
create table if not exists public.platform_ledger (
  id uuid primary key default gen_random_uuid(),
  account text not null,
  kind text not null,
  amount numeric(12,2) not null check (amount <> 0),
  user_id uuid references auth.users(id) on delete set null,
  reference text unique,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists platform_ledger_account_idx on public.platform_ledger (account, created_at desc);
create index if not exists platform_ledger_user_idx on public.platform_ledger (user_id);
alter table public.platform_ledger enable row level security;
drop policy if exists "Staff read platform ledger" on public.platform_ledger;
create policy "Staff read platform ledger" on public.platform_ledger for select to authenticated using (public.is_staff());

create table if not exists public.streak_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_streak int not null default 0 check (current_streak >= 0),
  longest_streak int not null default 0 check (longest_streak >= 0),
  last_claim_date date,
  cycle_day int not null default 0 check (cycle_day between 0 and 7),
  freezes int not null default 0 check (freezes between 0 and 2),
  streak_balance numeric(12,2) not null default 0 check (streak_balance >= 0),
  total_earned numeric(12,2) not null default 0 check (total_earned >= 0),
  updated_at timestamptz not null default now()
);
alter table public.streak_state enable row level security;
drop policy if exists "Read own streak" on public.streak_state;
create policy "Read own streak" on public.streak_state for select to authenticated using (user_id = (select auth.uid()) or (select public.is_staff()));

create table if not exists public.streak_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('claim', 'freeze', 'convert', 'spend', 'withdraw', 'adjust')),
  amount numeric(12,2) not null check (amount <> 0 or kind = 'freeze'),
  balance_after numeric(12,2) not null check (balance_after >= 0),
  day_no int,
  on_date date not null,
  ref text unique,
  ref_type text,
  ref_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists streak_ledger_user_idx on public.streak_ledger (user_id, created_at desc);
create unique index if not exists streak_ledger_one_claim_a_day on public.streak_ledger (user_id, on_date) where kind = 'claim';
create index if not exists streak_ledger_ref_idx on public.streak_ledger (ref_type, ref_id) where kind = 'spend';
alter table public.streak_ledger enable row level security;
drop policy if exists "Read own streak ledger" on public.streak_ledger;
create policy "Read own streak ledger" on public.streak_ledger for select to authenticated using (user_id = (select auth.uid()) or (select public.is_staff()));

revoke all on public.streak_state, public.streak_ledger, public.platform_ledger from anon, authenticated;
grant select on public.streak_state, public.streak_ledger, public.platform_ledger to authenticated;

alter table public.notification_preferences add column if not exists streak_reminders boolean not null default true;

create or replace function public._lagos_today()
returns date
language sql
stable
set search_path = public
as $$
  select (now() at time zone 'Africa/Lagos')::date;
$$;

create or replace function public._streak_reward(p_day int)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case when p_day = 7 then public.setting_num('streak_day7_reward', 5) else public.setting_num('streak_daily_reward', 1) end;
$$;

create or replace function public.streak_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  today date := public._lagos_today();
  s public.streak_state;
  claimed boolean;
  gap int;
  alive boolean;
  cur int;
  done int;
  next_day int;
  days jsonb;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into s from public.streak_state where user_id = me;
  claimed := coalesce(s.last_claim_date = today, false);
  gap := today - s.last_claim_date;
  alive := gap is not null and (gap <= 1 or (gap = 2 and s.freezes > 0));
  cur := case when alive then coalesce(s.current_streak, 0) else 0 end;
  done := case when claimed then s.cycle_day else cur % 7 end;
  next_day := case when claimed then (s.cycle_day % 7) + 1 else done + 1 end;

  select jsonb_agg(jsonb_build_object(
           'day', i,
           'reward', public._streak_reward(i),
           'done', i <= done,
           'today', case when claimed then i = s.cycle_day else i = done + 1 end)
         order by i)
    into days
    from generate_series(1, 7) i;

  return jsonb_build_object(
    'eligible', exists (select 1 from public.profiles where id = me and account_type = 'student'),
    'streak', cur,
    'longest', coalesce(s.longest_streak, 0),
    'claimed_today', claimed,
    'claimable', not claimed,
    'next_day', next_day,
    'next_reward', public._streak_reward(next_day),
    'next_at', (date_trunc('day', now() at time zone 'Africa/Lagos') + interval '1 day') at time zone 'Africa/Lagos',
    'freeze_will_save', not claimed and gap = 2 and coalesce(s.freezes, 0) > 0,
    'at_risk', not claimed and gap = 1,
    'days', days,
    'balance', coalesce(s.streak_balance, 0),
    'freezes', coalesce(s.freezes, 0),
    'total_earned', coalesce(s.total_earned, 0),
    'moved_today', coalesce((select sum(-amount) from public.streak_ledger where user_id = me and kind = 'convert' and on_date = today), 0),
    'move_daily_max', public.setting_num('streak_convert_daily_max', 50),
    'reminders', coalesce((select streak_reminders from public.notification_preferences where user_id = me), true)
  );
end;
$$;

create or replace function public.claim_streak()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  today date := public._lagos_today();
  s public.streak_state;
  gap int;
  used_freeze boolean := false;
  got_freeze boolean := false;
  new_streak int;
  day int;
  reward numeric;
  frz int;
  bal numeric;
  ref text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.profiles where id = me and account_type = 'student') then
    raise exception 'Streaks are for students';
  end if;

  insert into public.streak_state (user_id) values (me) on conflict (user_id) do nothing;
  select * into s from public.streak_state where user_id = me for update;

  gap := today - s.last_claim_date;
  if gap is not null and gap < 1 then
    raise exception 'Already claimed today';
  end if;

  frz := s.freezes;
  if gap = 1 then
    new_streak := s.current_streak + 1;
  elsif gap = 2 and frz > 0 then
    new_streak := s.current_streak + 1;
    frz := frz - 1;
    used_freeze := true;
  else
    new_streak := 1;
  end if;

  day := ((new_streak - 1) % 7) + 1;
  reward := public._streak_reward(day);
  if day = 7 and frz < 2 then
    frz := frz + 1;
    got_freeze := true;
  end if;
  bal := s.streak_balance + reward;
  ref := 'streak_claim_' || me || '_' || to_char(today, 'YYYYMMDD');

  update public.streak_state
     set current_streak = new_streak,
         longest_streak = greatest(longest_streak, new_streak),
         last_claim_date = today,
         cycle_day = day,
         freezes = frz,
         streak_balance = bal,
         total_earned = total_earned + reward,
         updated_at = now()
   where user_id = me;

  if used_freeze then
    insert into public.streak_ledger (user_id, kind, amount, balance_after, day_no, on_date, ref, note)
    values (me, 'freeze', 0, s.streak_balance, day, today, ref || '_freeze', 'Freeze used');
  end if;
  insert into public.streak_ledger (user_id, kind, amount, balance_after, day_no, on_date, ref, note)
  values (me, 'claim', reward, bal, day, today, ref, 'Day ' || day);

  insert into public.platform_ledger (account, kind, amount, user_id, reference, note)
  values ('streak_rewards', 'streak_reward', -reward, me, ref, 'Streak day ' || day);

  return jsonb_build_object(
    'reward', reward, 'day', day, 'streak', new_streak, 'balance', bal,
    'freezes', frz, 'used_freeze', used_freeze, 'got_freeze', got_freeze);
end;
$$;

create or replace function public.streak_history(p_limit int default 30)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'kind', l.kind, 'amount', l.amount, 'balance_after', l.balance_after,
           'day_no', l.day_no, 'note', l.note, 'ref_type', l.ref_type, 'ref_id', l.ref_id, 'created_at', l.created_at)
         order by l.created_at desc, l.kind), '[]'::jsonb)
    from (select * from public.streak_ledger
           where user_id = auth.uid()
           order by created_at desc
           limit least(greatest(coalesce(p_limit, 30), 1), 100)) l;
$$;

-- The user's "withdraw": streak money becomes normal wallet money (daily cap).
create or replace function public.streak_move_to_wallet(p_amount numeric default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  today date := public._lagos_today();
  w public.wallets;
  s public.streak_state;
  cap numeric := public.setting_num('wallet_cap', 200000);
  daily numeric := public.setting_num('streak_convert_daily_max', 50);
  minimum numeric := public.setting_num('streak_convert_min', 1);
  moved numeric;
  amt numeric;
  ref text := 'stw_' || replace(gen_random_uuid()::text, '-', '');
begin
  if me is null then raise exception 'Sign in first'; end if;

  insert into public.wallets (user_id) values (me) on conflict (user_id) do nothing;
  select * into w from public.wallets where user_id = me for update;
  select * into s from public.streak_state where user_id = me for update;
  if not found or s.streak_balance <= 0 then
    raise exception 'No streak money yet';
  end if;
  if w.status <> 'active' then
    raise exception 'Your wallet is on hold. Contact support.';
  end if;

  select coalesce(sum(-amount), 0) into moved
    from public.streak_ledger where user_id = me and kind = 'convert' and on_date = today;
  if moved >= daily then
    raise exception 'Daily limit reached. Try again tomorrow.';
  end if;

  amt := round(coalesce(p_amount, least(s.streak_balance, daily - moved)), 2);
  if amt < minimum then
    raise exception 'Move at least %', public._naira(minimum);
  end if;
  if amt > s.streak_balance then
    raise exception 'You only have %', public._naira(s.streak_balance);
  end if;
  if moved + amt > daily then
    raise exception 'You can move % more today', public._naira(daily - moved);
  end if;
  if w.balance + amt > cap then
    raise exception 'Your wallet can hold up to %', public._naira(cap);
  end if;

  update public.streak_state set streak_balance = streak_balance - amt, updated_at = now() where user_id = me;
  insert into public.streak_ledger (user_id, kind, amount, balance_after, on_date, ref, ref_type, note)
  values (me, 'convert', -amt, s.streak_balance - amt, today, ref, 'wallet', 'Moved to wallet');
  perform public.wallet_apply(me, amt, 'transfer_in', 'streak', 'streak', null, ref || '_in', 'Streak moved to wallet');

  return jsonb_build_object('moved', amt, 'streak_balance', s.streak_balance - amt,
    'wallet_balance', (select balance from public.wallets where user_id = me));
end;
$$;

-- Purchase debit: wallet first, then streak money for any shortfall.
-- Same signature as wallet_apply (p_amount is negative). Never use for transfers to people.
create or replace function public.wallet_debit_with_streak(
  p_user uuid, p_amount numeric, p_kind text, p_purpose text,
  p_ref_type text default null, p_ref_id uuid default null, p_reference text default null, p_note text default null)
returns public.wallet_entries
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  w public.wallets;
  s public.streak_state;
  e public.wallet_entries;
  need numeric;
  cover numeric := 0;
  ref text;
begin
  if p_kind = 'p2p_out' then
    raise exception 'Streak money cannot be sent to people';
  end if;
  if p_amount is null or p_amount >= 0 then
    return public.wallet_apply(p_user, p_amount, p_kind, p_purpose, p_ref_type, p_ref_id, p_reference, p_note);
  end if;

  insert into public.wallets (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into w from public.wallets where user_id = p_user for update;

  if p_reference is not null then
    select * into e from public.wallet_entries where reference = p_reference;
    if found then
      return e;
    end if;
  end if;

  if w.status <> 'active' then
    raise exception 'Your wallet is frozen. Contact support.';
  end if;

  need := -p_amount;
  if w.balance < need then
    select * into s from public.streak_state where user_id = p_user for update;
    if not found or w.balance + s.streak_balance < need then
      raise exception 'Not enough wallet balance';
    end if;
    cover := need - w.balance;
    ref := 'streak_' || coalesce(p_reference, replace(gen_random_uuid()::text, '-', ''));
    update public.streak_state set streak_balance = streak_balance - cover, updated_at = now() where user_id = p_user;
    insert into public.streak_ledger (user_id, kind, amount, balance_after, on_date, ref, ref_type, ref_id, note)
    values (p_user, 'spend', -cover, s.streak_balance - cover, public._lagos_today(), ref, p_ref_type, p_ref_id,
            'Paid ' || public._naira(need) || ': wallet ' || public._naira(w.balance) || ' + streak ' || public._naira(cover));
    perform public.wallet_apply(p_user, cover, 'transfer_in', 'streak', 'streak', null, ref || '_in', 'Streak used');
    -- Same transaction means the same now(); keep the streak line listed just before the payment.
    update public.wallet_entries set created_at = created_at - interval '1 millisecond' where reference = ref || '_in';
  end if;

  return public.wallet_apply(p_user, p_amount, p_kind, p_purpose, p_ref_type, p_ref_id, p_reference,
    case when cover > 0 then concat_ws(' · ', nullif(p_note, ''), public._naira(cover) || ' from streak') else p_note end);
end;
$$;

-- Receipt helper: how much of a payment came from streak money.
create or replace function public.my_streak_paid(p_ref_type text, p_ref_id uuid, p_reference text default null)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(-amount), 0) from public.streak_ledger
   where user_id = auth.uid() and kind = 'spend'
     and (case when p_reference is not null then ref = 'streak_' || p_reference
               else ref_type = p_ref_type and ref_id = p_ref_id end);
$$;

create or replace function public.set_streak_reminders(p_on boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first'; end if;
  insert into public.notification_preferences (user_id, streak_reminders) values (me, coalesce(p_on, true))
  on conflict (user_id) do update set streak_reminders = excluded.streak_reminders, updated_at = now();
  return coalesce(p_on, true);
end;
$$;

-- 18:00 Lagos: nudge students who haven't claimed today and would lose a 2+ day streak.
create or replace function public.send_streak_reminders()
returns int
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  today date := public._lagos_today();
  r record;
  n int := 0;
begin
  for r in
    select s.user_id, s.current_streak
      from public.streak_state s
      join public.profiles p on p.id = s.user_id and p.account_type = 'student'
      left join public.notification_preferences np on np.user_id = s.user_id
     where s.current_streak >= 2
       and (s.last_claim_date = today - 1 or (s.last_claim_date = today - 2 and s.freezes > 0))
       and coalesce(np.streak_reminders, true)
  loop
    insert into public.reminder_log (kind, ref_id, user_id, on_date, sent_at)
    values ('streak', r.user_id, r.user_id, today, now())
    on conflict do nothing;
    if found then
      insert into public.notifications (user_id, title, body, link, category, app_audience, group_key)
      values (r.user_id, 'Keep your ' || r.current_streak || '-day streak', 'Claim today''s reward before midnight.', '/streak', 'streak', 'student', 'streak');
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

revoke all on function public._lagos_today() from public, anon;
revoke all on function public._streak_reward(int) from public, anon, authenticated;
revoke all on function public.streak_status() from public, anon;
revoke all on function public.claim_streak() from public, anon;
revoke all on function public.streak_history(int) from public, anon;
revoke all on function public.streak_move_to_wallet(numeric) from public, anon;
revoke all on function public.my_streak_paid(text, uuid, text) from public, anon;
revoke all on function public.set_streak_reminders(boolean) from public, anon;
revoke all on function public.wallet_debit_with_streak(uuid, numeric, text, text, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.send_streak_reminders() from public, anon, authenticated;

grant execute on function public._lagos_today() to authenticated;
grant execute on function public.streak_status() to authenticated;
grant execute on function public.claim_streak() to authenticated;
grant execute on function public.streak_history(int) to authenticated;
grant execute on function public.streak_move_to_wallet(numeric) to authenticated;
grant execute on function public.my_streak_paid(text, uuid, text) to authenticated;
grant execute on function public.set_streak_reminders(boolean) to authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'campusos-streak-reminders';
select cron.schedule('campusos-streak-reminders', '0 17 * * *', 'select public.send_streak_reminders()');
