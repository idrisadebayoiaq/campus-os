-- Advisor fixes for the streak tables.
revoke all on function public._streak_reward(int) from authenticated;

create index if not exists platform_ledger_user_idx on public.platform_ledger (user_id);

drop policy if exists "Read own streak" on public.streak_state;
create policy "Read own streak" on public.streak_state for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));

drop policy if exists "Read own streak ledger" on public.streak_ledger;
create policy "Read own streak ledger" on public.streak_ledger for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
