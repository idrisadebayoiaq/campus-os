-- 1) The student app sends method 'id_document' (and the portal 'institution_invite'),
--    which the method check rejects. Map app names onto the stored values so
--    installed APKs work without an update.
create or replace function public.normalize_verification_method()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.method := case
    when new.method in ('school_email', 'document', 'manual', 'integration') then new.method
    when new.method in ('id_document', 'student_id', 'nin', 'drivers_license', 'voters_card') then 'document'
    when new.method = 'institution_invite' then 'manual'
    else 'manual'
  end;
  return new;
end;
$$;

drop trigger if exists student_verifications_normalize_method on public.student_verifications;
create trigger student_verifications_normalize_method
  before insert or update of method on public.student_verifications
  for each row execute function public.normalize_verification_method();

-- 2) Pilot testers (the same students who get the signup bonus) also get
--    Premium and a verified badge.
create or replace function public.make_pilot_student(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.student_subscriptions (user_id, status, started_at, ends_at, auto_renew, pay_method)
  values (p_user, 'active', now(), now() + interval '365 days', false, 'wallet')
  on conflict (user_id) do update
    set status = 'active', ends_at = greatest(public.student_subscriptions.ends_at, now() + interval '365 days'),
        auto_renew = false, updated_at = now();

  update public.student_profiles set verification_level = 'verified', updated_at = now() where user_id = p_user;
  update public.student_enrollments set verification_status = 'verified', verified_at = now()
  where user_id = p_user and is_primary;

  if not exists (
    select 1 from public.student_verifications
    where user_id = p_user and status = 'approved' and review_note = 'Pilot tester'
  ) then
    insert into public.student_verifications (user_id, method, status, review_note, reviewed_at)
    values (p_user, 'manual', 'approved', 'Pilot tester', now());
  end if;
end;
$$;

revoke all on function public.make_pilot_student(uuid) from public, anon, authenticated;

create or replace function public.grant_test_signup_bonus()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  remaining int;
  amount numeric;
begin
  begin
    update public.platform_settings
    set value = to_jsonb((value #>> '{}')::int - 1), updated_at = now()
    where key = 'test_signup_bonus_left' and (value #>> '{}')::int > 0
    returning (value #>> '{}')::int into remaining;
    if not found then
      return new;
    end if;

    select (value #>> '{}')::numeric into amount
    from public.platform_settings where key = 'test_signup_bonus_amount';

    perform public.wallet_apply(
      new.user_id, coalesce(amount, 500000), 'topup', 'signup_bonus',
      null, null, 'signup-bonus-' || new.user_id, 'Testing signup bonus');
    perform public.make_pilot_student(new.user_id);
  exception when others then
    -- Never block a signup because of the pilot perks.
    null;
  end;
  return new;
end;
$$;

-- Enrollment is created later during onboarding: keep pilot testers verified there too.
create or replace function public.pilot_enrollment_verified()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.student_verifications
    where user_id = new.user_id and status = 'approved' and review_note = 'Pilot tester'
  ) then
    new.verification_status := 'verified';
    new.verified_at := coalesce(new.verified_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists student_enrollments_pilot_verified on public.student_enrollments;
create trigger student_enrollments_pilot_verified
  before insert on public.student_enrollments
  for each row execute function public.pilot_enrollment_verified();

-- Students who already received the bonus.
select public.make_pilot_student(user_id)
from (select distinct user_id from public.wallet_entries where purpose = 'signup_bonus') t
where exists (select 1 from public.student_profiles sp where sp.user_id = t.user_id);

-- 3) Seeded test businesses get an active plan so plan-only tools (payment requests, team) work.
insert into public.subscription_plans (business_id, plan_code, status, starts_at, ends_at)
select b.id, 'business', 'active', now(), now() + interval '365 days'
from public.business_profiles b
where b.slug like 'seed-%'
  and not exists (select 1 from public.subscription_plans p where p.business_id = b.id);
