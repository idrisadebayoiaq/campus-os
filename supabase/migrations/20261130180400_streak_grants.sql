-- Reads go through RLS; all writes go through the streak RPCs.
revoke all on public.streak_state, public.streak_ledger, public.platform_ledger from anon, authenticated;
grant select on public.streak_state, public.streak_ledger, public.platform_ledger to authenticated;
