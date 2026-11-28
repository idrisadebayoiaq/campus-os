-- Testing period: the next N students who sign up get a wallet balance so the
-- team can try payments end to end. Set test_signup_bonus_left to 0 to stop it.

insert into public.platform_settings (key, value, description) values
  ('test_signup_bonus_left', '10'::jsonb, 'Students still to receive the testing signup bonus'),
  ('test_signup_bonus_amount', '500000'::jsonb, 'Testing signup bonus added to a new student wallet (naira)')
on conflict (key) do update set value = excluded.value, description = excluded.description, updated_at = now();

-- The bonus is above the normal cap, so lift the cap while testing.
update public.platform_settings
set value = '1000000'::jsonb, updated_at = now()
where key = 'wallet_cap' and (value #>> '{}')::numeric < 1000000;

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
  exception when others then
    -- Never block a signup because of the bonus.
    null;
  end;
  return new;
end;
$$;

revoke all on function public.grant_test_signup_bonus() from public, anon, authenticated;

drop trigger if exists student_test_signup_bonus on public.student_profiles;
create trigger student_test_signup_bonus
  after insert on public.student_profiles
  for each row execute function public.grant_test_signup_bonus();
