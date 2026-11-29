-- Identity checks now run on ID Analyzer (document OCR + selfie face match).
-- Didit was never live; any rows it wrote are relabelled.

update public.identity_checks set provider = 'idanalyzer' where provider = 'didit';
alter table public.identity_checks alter column provider set default 'idanalyzer';

-- Called by the identity-verify edge function with the provider's verdict for a fresh check.
create or replace function public.record_identity_check(
  p_user uuid,
  p_kind text,
  p_status text,
  p_sandbox boolean,
  p_request_id text,
  p_document_type text,
  p_id_last4 text,
  p_holder_name text,
  p_reason text
) returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  label text := case when p_kind = 'nin' then 'NIN' else coalesce(nullif(p_document_type, ''), 'ID document') end;
begin
  insert into public.identity_checks (user_id, kind, provider, status, sandbox, request_id, document_type, id_last4, holder_name, reason)
  values (p_user, p_kind, 'idanalyzer', p_status, p_sandbox, p_request_id, p_document_type, p_id_last4, p_holder_name, p_reason);

  if p_status = 'approved' then
    insert into public.student_verifications (user_id, method, status, review_note, reviewed_at, document_type, document_number)
    values (p_user, 'integration', 'approved', 'ID Analyzer ' || label || ' check', now(), label, p_id_last4);
    update public.student_profiles set verification_level = 'verified', updated_at = now() where user_id = p_user;
    update public.student_enrollments set verification_status = 'verified', verified_at = now()
     where user_id = p_user and is_primary;
    perform public.notify_user(p_user, 'You''re verified', 'Your ' || label || ' check passed.', '/verify');
  elsif p_status = 'review' then
    insert into public.student_verifications (user_id, method, status, review_note, document_type, document_number)
    values (p_user, 'integration', 'pending', 'ID Analyzer ' || label || ' check needs review: ' || coalesce(p_reason, ''), label, p_id_last4);
  end if;
end;
$$;

-- Called by the idanalyzer-webhook function when a reviewer changes a transaction's decision in the portal.
create or replace function public.apply_identity_review(p_request text, p_status text, p_reason text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  u uuid;
  k text;
  lbl text;
begin
  if p_status not in ('approved', 'declined', 'review') then return 'ignored'; end if;

  select user_id, kind into u, k
    from public.identity_checks
   where request_id = p_request
   order by created_at desc
   limit 1;
  if u is null then return 'unknown'; end if;

  update public.identity_checks
     set status = p_status, reason = coalesce(p_reason, reason)
   where request_id = p_request;

  lbl := case when k = 'nin' then 'NIN' else 'ID document' end;

  if p_status = 'approved' then
    update public.student_verifications
       set status = 'approved', reviewed_at = now(),
           review_note = 'ID Analyzer ' || lbl || ' check approved after review'
     where user_id = u and method = 'integration' and status = 'pending' and review_note like 'ID Analyzer%';
    if not found then
      insert into public.student_verifications (user_id, method, status, review_note, reviewed_at)
      values (u, 'integration', 'approved', 'ID Analyzer ' || lbl || ' check approved after review', now());
    end if;
    update public.student_profiles set verification_level = 'verified', updated_at = now() where user_id = u;
    update public.student_enrollments set verification_status = 'verified', verified_at = now()
     where user_id = u and is_primary;
    perform public.notify_user(u, 'You''re verified', 'Your ' || lbl || ' check passed after review.', '/verify');
  elsif p_status = 'declined' then
    update public.student_verifications
       set status = 'rejected', reviewed_at = now(),
           review_note = 'ID Analyzer ' || lbl || ' check declined: ' || coalesce(p_reason, '')
     where user_id = u and method = 'integration' and status = 'pending' and review_note like 'ID Analyzer%';
    perform public.notify_user(u, 'ID check didn''t pass', coalesce(p_reason, 'Try again with clearer photos.'), '/verify');
  end if;

  return p_status;
end;
$$;

revoke all on function public.apply_identity_review(text, text, text) from public, anon, authenticated;
grant execute on function public.apply_identity_review(text, text, text) to service_role;
