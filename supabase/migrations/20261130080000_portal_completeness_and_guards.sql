-- Portal completeness fixes:
-- 1) Prevent non-staff applicants from approving their own business_applications or altering review fields.
-- 2) Allow applicants to replace/delete their own application_documents while draft/needs_changes/submitted.
-- 3) Allow platform staff (admin/moderator) to read all payouts on /admin/payments (including student sellers).

create or replace function public.guard_business_application_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_staff() or public.is_dashboard_session() then
    return new;
  end if;

  if auth.uid() <> old.user_id then
    raise exception 'Not allowed';
  end if;

  if old.status::text not in ('draft', 'needs_changes', 'submitted') then
    raise exception 'This application has already been decided';
  end if;

  if new.status::text not in ('draft', 'submitted') then
    raise exception 'Applicants can only save a draft or submit for review';
  end if;

  if new.user_id is distinct from old.user_id
     or new.business_type is distinct from old.business_type
     or new.reviewed_by is distinct from old.reviewed_by
     or new.reviewed_at is distinct from old.reviewed_at
     or new.decision_reason is distinct from old.decision_reason
     or new.admin_notes is distinct from old.admin_notes then
    raise exception 'Review fields cannot be changed by applicants';
  end if;

  if new.status::text = 'submitted' and old.status::text <> 'submitted' then
    new.submitted_at := now();
  end if;

  return new;
end;
$$;

drop trigger if exists business_applications_applicant_guard on public.business_applications;
create trigger business_applications_applicant_guard
before update on public.business_applications
for each row
execute function public.guard_business_application_update();

drop policy if exists "Applicants update own draft or needs_changes" on public.business_applications;
create policy "Applicants update own draft or needs_changes"
on public.business_applications
for update
to authenticated
using (
  public.is_staff()
  or (
    auth.uid() = user_id
    and status = any (array['draft'::public.application_status, 'needs_changes'::public.application_status, 'submitted'::public.application_status])
  )
)
with check (
  public.is_staff()
  or (
    auth.uid() = user_id
    and status = any (array['draft'::public.application_status, 'submitted'::public.application_status])
  )
);

drop policy if exists "Applicants delete own pending application docs" on public.application_documents;
create policy "Applicants delete own pending application docs"
on public.application_documents
for delete
to authenticated
using (
  public.is_staff()
  or (
    uploaded_by = auth.uid()
    and exists (
      select 1
      from public.business_applications a
      where a.id = application_documents.application_id
        and a.user_id = auth.uid()
        and a.status = any (array['draft'::public.application_status, 'needs_changes'::public.application_status, 'submitted'::public.application_status])
    )
  )
);

drop policy if exists "Staff read payouts" on public.payouts;
create policy "Staff read payouts"
on public.payouts
for select
to authenticated
using (public.is_staff());
