-- Tighten execute permissions on trigger function and use (select auth.uid()) in RLS policies.

revoke all on function public.guard_business_application_update() from public, anon, authenticated;
grant execute on function public.guard_business_application_update() to service_role;

drop policy if exists "Applicants update own draft or needs_changes" on public.business_applications;
create policy "Applicants update own draft or needs_changes"
on public.business_applications
for update
to authenticated
using (
  public.is_staff()
  or (
    (select auth.uid()) = user_id
    and status = any (array['draft'::public.application_status, 'needs_changes'::public.application_status, 'submitted'::public.application_status])
  )
)
with check (
  public.is_staff()
  or (
    (select auth.uid()) = user_id
    and status = any (array['draft'::public.application_status, 'submitted'::public.application_status])
  )
);

drop policy if exists "Applicants delete own pending application docs" on public.application_documents;
create policy "Applicants delete own pending application docs"
on public.application_documents
for delete
to authenticated
using (
  uploaded_by = (select auth.uid())
  and exists (
    select 1
    from public.business_applications a
    where a.id = application_documents.application_id
      and a.user_id = (select auth.uid())
      and a.status = any (array['draft'::public.application_status, 'needs_changes'::public.application_status, 'submitted'::public.application_status])
  )
);
