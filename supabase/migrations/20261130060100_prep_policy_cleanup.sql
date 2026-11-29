-- Clean up trigger execute permissions and consolidate prep_cbt_questions SELECT RLS policy.

revoke execute on function public.mark_prep_study_plan_task() from public, anon, authenticated;
grant execute on function public.mark_prep_study_plan_task() to service_role;

drop policy if exists "Authenticated read active prep CBT questions" on public.prep_cbt_questions;
drop policy if exists "Staff manage prep CBT questions" on public.prep_cbt_questions;

create policy "Authenticated read prep CBT questions"
  on public.prep_cbt_questions
  for select
  to authenticated
  using (is_active = true or public.is_staff());

create policy "Staff insert prep CBT questions"
  on public.prep_cbt_questions
  for insert
  to authenticated
  with check (public.is_staff());

create policy "Staff update prep CBT questions"
  on public.prep_cbt_questions
  for update
  to authenticated
  using (public.is_staff())
  with check (public.is_staff());

create policy "Staff delete prep CBT questions"
  on public.prep_cbt_questions
  for delete
  to authenticated
  using (public.is_staff());
