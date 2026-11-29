-- Students' viewings and payment screens listen for offer changes; marketplace orders too.
do $$
declare
  t text;
begin
  foreach t in array array['payment_requests', 'market_orders'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Room offers and ordinary bills can both be declined; tell the business which one it was.
create or replace function public.decline_payment_request(p_request uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.payment_requests;
begin
  select * into r from public.payment_requests where id = p_request and student_id = auth.uid() for update;
  if not found then
    raise exception 'Offer not found';
  end if;
  if r.status <> 'pending' then
    raise exception 'This offer is already %', r.status;
  end if;
  update public.payment_requests set status = 'declined' where id = r.id;
  if r.unit_id is not null then
    perform public._release_offer_unit(r.unit_id);
  end if;
  if r.inspection_id is not null then
    perform public.notify_business_team(r.business_id, 'Offer declined', 'The student chose not to take "' || r.title || '".', '/listings/inspections');
  else
    perform public.notify_business_team(r.business_id, 'Payment request declined', 'The student declined "' || r.title || '".', '/requests');
  end if;
end;
$$;

revoke all on function public.decline_payment_request(uuid) from public, anon;
grant execute on function public.decline_payment_request(uuid) to authenticated;
