-- Two codes for the wallet:
--   * wallet passcode (6 digits, existing pin_hash) opens the wallet,
--   * transfer PIN (4 digits, new) approves transfers and payments.
-- People who already have a passcode create their transfer PIN the next time they pay,
-- after typing the passcode once.

alter table public.payment_security
  add column if not exists txn_pin_hash text,
  add column if not exists txn_failed_attempts integer not null default 0,
  add column if not exists txn_locked_until timestamptz;

create or replace function public._txn_pin_is_acceptable(p_pin text)
returns boolean
language sql
immutable
as $$
  select p_pin ~ '^[0-9]{4}$'
     and p_pin !~ '^(.)\1{3}$'
     and p_pin not in ('1234', '4321', '0123', '1212', '2580', '1122');
$$;

create or replace function public._txn_pin_attempt(p_uid uuid, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  r public.payment_security;
  n integer;
begin
  select * into r from public.payment_security where user_id = p_uid for update;
  if not found or r.txn_pin_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'no_pin');
  end if;
  if r.txn_locked_until is not null and r.txn_locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', r.txn_locked_until);
  end if;
  if r.txn_pin_hash = crypt(coalesce(p_pin, ''), r.txn_pin_hash) then
    update public.payment_security set txn_failed_attempts = 0, txn_locked_until = null where user_id = p_uid;
    return jsonb_build_object('ok', true);
  end if;
  n := r.txn_failed_attempts + 1;
  if n >= 5 then
    update public.payment_security
       set txn_failed_attempts = 0, txn_locked_until = now() + interval '15 minutes'
     where user_id = p_uid;
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', now() + interval '15 minutes');
  end if;
  update public.payment_security set txn_failed_attempts = n where user_id = p_uid;
  return jsonb_build_object('ok', false, 'reason', 'wrong', 'remaining', 5 - n);
end;
$$;

revoke all on function public._txn_pin_attempt(uuid, text) from public, anon, authenticated;

create or replace function public.verify_transfer_pin(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  return public._txn_pin_attempt(auth.uid(), p_pin);
end;
$$;

-- p_current: the transfer PIN when changing it, or the wallet passcode when creating it the first time.
create or replace function public.set_transfer_pin(p_pin text, p_current text)
returns void
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  uid uuid := auth.uid();
  r public.payment_security;
  res jsonb;
begin
  if uid is null then raise exception 'Sign in first'; end if;
  if not public._txn_pin_is_acceptable(p_pin) then
    raise exception 'Use 4 digits that are not all the same or an easy run like 1234';
  end if;
  select * into r from public.payment_security where user_id = uid;
  if not found then
    raise exception 'Create your wallet passcode first';
  end if;
  if r.txn_pin_hash is not null then
    res := public._txn_pin_attempt(uid, p_current);
    if coalesce((res ->> 'ok')::boolean, false) is not true then
      if res ->> 'reason' = 'locked' then raise exception 'Too many wrong tries. Try again in 15 minutes.'; end if;
      raise exception 'Your current transfer PIN is not right';
    end if;
  else
    res := public._pin_attempt(uid, p_current);
    if coalesce((res ->> 'ok')::boolean, false) is not true then
      if res ->> 'reason' = 'locked' then raise exception 'Too many wrong tries. Try again in 15 minutes.'; end if;
      raise exception 'Your wallet passcode is not right';
    end if;
  end if;
  update public.payment_security
     set txn_pin_hash = crypt(p_pin, gen_salt('bf')), txn_failed_attempts = 0, txn_locked_until = null, updated_at = now()
   where user_id = uid;
  perform public.notify_user(
    uid,
    case when r.txn_pin_hash is null then 'Transfer PIN set' else 'Transfer PIN changed' end,
    case when r.txn_pin_hash is null then 'You will use it to approve transfers and payments.' else 'If this was not you, change it now and contact support.' end,
    '/payment-security'
  );
end;
$$;

create or replace function public.reset_transfer_pin(p_pin text)
returns void
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  uid uuid := auth.uid();
  fresh boolean;
begin
  if uid is null then raise exception 'Sign in first'; end if;
  if not public._txn_pin_is_acceptable(p_pin) then
    raise exception 'Use 4 digits that are not all the same or an easy run like 1234';
  end if;
  select exists (
    select 1
      from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
     where a ->> 'method' in ('password', 'otp', 'magiclink')
       and (a ->> 'timestamp')::bigint > extract(epoch from now())::bigint - 300
  ) into fresh;
  if not fresh then
    raise exception 'Confirm your account password first, then try again';
  end if;
  update public.payment_security
     set txn_pin_hash = crypt(p_pin, gen_salt('bf')), txn_failed_attempts = 0, txn_locked_until = null, updated_at = now()
   where user_id = uid;
  if not found then
    raise exception 'Create your wallet passcode first';
  end if;
  perform public.notify_user(uid, 'Transfer PIN reset', 'If this was not you, change it now and contact support.', '/payment-security');
end;
$$;

create or replace function public.payment_pin_status()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  r public.payment_security;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into r from public.payment_security where user_id = auth.uid();
  return jsonb_build_object(
    'has_pin', found,
    'has_transfer_pin', found and r.txn_pin_hash is not null,
    'locked_until', case when found and r.locked_until > now() then r.locked_until else null end
  );
end;
$$;

grant execute on function public.verify_transfer_pin(text) to authenticated;
grant execute on function public.set_transfer_pin(text, text) to authenticated;
grant execute on function public.reset_transfer_pin(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Identity checks (NIN + selfie, passport / ID card scan) run by the identity-verify edge function.

create table if not exists public.identity_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('nin', 'document')),
  provider text not null default 'didit',
  status text not null check (status in ('approved', 'declined', 'review', 'error')),
  sandbox boolean not null default false,
  request_id text,
  document_type text,
  id_last4 text,
  holder_name text,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists identity_checks_user_idx on public.identity_checks (user_id, created_at desc);

alter table public.identity_checks enable row level security;

drop policy if exists identity_checks_own_read on public.identity_checks;
create policy identity_checks_own_read on public.identity_checks
  for select to authenticated using (user_id = auth.uid());

-- Called by the edge function (service role) with the provider's verdict.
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
  insert into public.identity_checks (user_id, kind, status, sandbox, request_id, document_type, id_last4, holder_name, reason)
  values (p_user, p_kind, p_status, p_sandbox, p_request_id, p_document_type, p_id_last4, p_holder_name, p_reason);

  if p_status = 'approved' then
    insert into public.student_verifications (user_id, method, status, review_note, reviewed_at, document_type, document_number)
    values (p_user, 'integration', 'approved', 'Didit ' || label || ' check', now(), label, p_id_last4);
    update public.student_profiles set verification_level = 'verified', updated_at = now() where user_id = p_user;
    update public.student_enrollments set verification_status = 'verified', verified_at = now()
     where user_id = p_user and is_primary;
    perform public.notify_user(p_user, 'You''re verified', 'Your ' || label || ' check passed.', '/verify');
  elsif p_status = 'review' then
    insert into public.student_verifications (user_id, method, status, review_note, document_type, document_number)
    values (p_user, 'integration', 'pending', 'Didit ' || label || ' check needs review: ' || coalesce(p_reason, ''), label, p_id_last4);
  end if;
end;
$$;

revoke all on function public.record_identity_check(uuid, text, text, boolean, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_identity_check(uuid, text, text, boolean, text, text, text, text, text) to service_role;
