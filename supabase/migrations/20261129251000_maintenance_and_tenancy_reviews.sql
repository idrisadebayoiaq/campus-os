-- Maintenance requests (tenant raises in the student app, owner/manager handles in the portal)
-- and tenancy reviews (a former tenant can rate the property / landlord).

-- ---------------------------------------------------------------------------
-- Maintenance requests
-- ---------------------------------------------------------------------------

create table if not exists public.maintenance_requests (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references public.tenancies(id) on delete cascade,
  business_id uuid not null references public.business_profiles(id) on delete cascade,
  unit_id uuid not null references public.property_units(id) on delete cascade,
  student_id uuid not null references auth.users(id) on delete cascade,
  category text not null default 'other'
    check (category in ('plumbing', 'electrical', 'water', 'security', 'pests', 'furniture', 'cleaning', 'other')),
  title text not null check (char_length(title) between 3 and 120),
  details text check (details is null or char_length(details) <= 1500),
  urgency text not null default 'normal' check (urgency in ('low', 'normal', 'urgent')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed', 'cancelled')),
  business_note text check (business_note is null or char_length(business_note) <= 800),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists maintenance_requests_business_idx on public.maintenance_requests (business_id, status, created_at desc);
create index if not exists maintenance_requests_tenancy_idx on public.maintenance_requests (tenancy_id, created_at desc);

alter table public.maintenance_requests enable row level security;

drop policy if exists "Parties read maintenance" on public.maintenance_requests;
create policy "Parties read maintenance" on public.maintenance_requests
  for select to authenticated
  using (student_id = auth.uid() or public.can_manage_business(business_id));

-- Writes only go through the RPCs below.
grant select on public.maintenance_requests to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.maintenance_requests;
exception when duplicate_object or undefined_object then null;
end $$;

create or replace function public.raise_maintenance_request(
  p_tenancy uuid,
  p_title text,
  p_details text default null,
  p_category text default 'other',
  p_urgency text default 'normal'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.tenancies;
  unit_title text;
  new_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into t from public.tenancies where id = p_tenancy;
  if t.id is null or t.student_id <> auth.uid() then
    raise exception 'Tenancy not found';
  end if;
  if t.status not in ('active', 'upcoming') then
    raise exception 'You can only report problems for the home you live in now';
  end if;
  if char_length(trim(coalesce(p_title, ''))) < 3 then
    raise exception 'Say what the problem is';
  end if;
  if coalesce(p_category, 'other') not in ('plumbing', 'electrical', 'water', 'security', 'pests', 'furniture', 'cleaning', 'other') then
    raise exception 'Choose a category';
  end if;
  if coalesce(p_urgency, 'normal') not in ('low', 'normal', 'urgent') then
    raise exception 'Choose how urgent it is';
  end if;
  if (select count(*) from public.maintenance_requests m
       where m.tenancy_id = t.id and m.status in ('open', 'in_progress')) >= 10 then
    raise exception 'You already have 10 open requests. Wait for your agent to deal with them first.';
  end if;

  insert into public.maintenance_requests (tenancy_id, business_id, unit_id, student_id, category, title, details, urgency)
  values (t.id, t.business_id, t.unit_id, t.student_id, coalesce(p_category, 'other'), left(trim(p_title), 120),
          nullif(left(trim(coalesce(p_details, '')), 1500), ''), coalesce(p_urgency, 'normal'))
  returning id into new_id;

  select title into unit_title from public.property_units where id = t.unit_id;
  perform public.notify_business_team(
    t.business_id,
    case when coalesce(p_urgency, 'normal') = 'urgent' then 'Urgent repair request' else 'New repair request' end,
    coalesce(unit_title, 'A tenant') || ': ' || left(trim(p_title), 120),
    '/maintenance'
  );
  return new_id;
end;
$$;

-- Owner / manager moves a request along; the tenant is told each time.
create or replace function public.update_maintenance_request(p_request uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.maintenance_requests;
begin
  select * into m from public.maintenance_requests where id = p_request for update;
  if m.id is null or not public.can_manage_business(m.business_id) then
    raise exception 'Not allowed';
  end if;
  if p_status not in ('open', 'in_progress', 'resolved', 'closed') then
    raise exception 'That status is not allowed here';
  end if;
  if m.status = 'cancelled' then
    raise exception 'The tenant cancelled this request';
  end if;

  update public.maintenance_requests
     set status = p_status,
         business_note = coalesce(nullif(left(trim(coalesce(p_note, '')), 800), ''), business_note),
         updated_by = auth.uid(),
         updated_at = now(),
         resolved_at = case when p_status in ('resolved', 'closed') then coalesce(resolved_at, now()) else null end
   where id = m.id;

  if p_status is distinct from m.status or nullif(trim(coalesce(p_note, '')), '') is not null then
    perform public.notify_user(
      m.student_id,
      case p_status
        when 'in_progress' then 'Repair in progress'
        when 'resolved' then 'Repair done'
        when 'closed' then 'Repair request closed'
        else 'Repair request update'
      end,
      m.title || coalesce(' · ' || nullif(left(trim(coalesce(p_note, '')), 120), ''), ''),
      '/maintenance'
    );
  end if;
end;
$$;

-- The tenant can withdraw a request that is still open.
create or replace function public.cancel_maintenance_request(p_request uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.maintenance_requests;
begin
  select * into m from public.maintenance_requests where id = p_request for update;
  if m.id is null or m.student_id <> auth.uid() then
    raise exception 'Request not found';
  end if;
  if m.status not in ('open', 'in_progress') then
    raise exception 'This request is already %', replace(m.status, '_', ' ');
  end if;
  update public.maintenance_requests set status = 'cancelled', updated_by = auth.uid(), updated_at = now() where id = m.id;
  perform public.notify_business_team(m.business_id, 'Repair request cancelled', 'The tenant cancelled: ' || m.title, '/maintenance');
end;
$$;

revoke all on function public.raise_maintenance_request(uuid, text, text, text, text) from public, anon;
revoke all on function public.update_maintenance_request(uuid, text, text) from public, anon;
revoke all on function public.cancel_maintenance_request(uuid) from public, anon;
grant execute on function public.raise_maintenance_request(uuid, text, text, text, text) to authenticated;
grant execute on function public.update_maintenance_request(uuid, text, text) to authenticated;
grant execute on function public.cancel_maintenance_request(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Tenancy reviews
-- ---------------------------------------------------------------------------

alter table public.business_reviews
  add column if not exists tenancy_id uuid references public.tenancies(id) on delete set null;

-- The links are "set null" on delete, so allow zero after a delete; the RPCs require exactly one.
alter table public.business_reviews drop constraint if exists business_reviews_check;
alter table public.business_reviews add constraint business_reviews_check
  check (num_nonnulls(food_order_id, inspection_request_id, enquiry_id, tenancy_id) <= 1);

create unique index if not exists business_reviews_student_tenancy_key
  on public.business_reviews (student_id, tenancy_id) where tenancy_id is not null;

create or replace function public.tenancy_reviewable(p_tenancy uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.tenancies t
    where t.id = p_tenancy and t.student_id = auth.uid()
      and (t.status = 'ended' or (t.status = 'active' and t.end_date is not null and t.end_date < current_date))
  );
$$;

create or replace function public.submit_tenancy_review(p_tenancy uuid, p_rating integer, p_comment text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.tenancies;
  new_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to leave a review'; end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then raise exception 'Choose a rating from 1 to 5'; end if;
  select * into t from public.tenancies where id = p_tenancy;
  if t.id is null or not public.tenancy_reviewable(p_tenancy) then
    raise exception 'You can review a home after your tenancy has ended';
  end if;
  begin
    insert into public.business_reviews (business_id, student_id, tenancy_id, rating, comment)
    values (t.business_id, auth.uid(), t.id, p_rating, nullif(left(trim(coalesce(p_comment, '')), 800), ''))
    returning id into new_id;
  exception when unique_violation then
    raise exception 'You have already reviewed this stay';
  end;
  perform public.notify_business_team(
    t.business_id,
    'New ' || p_rating || '-star review from a tenant',
    coalesce(nullif(trim(p_comment), ''), 'A former tenant rated you ' || p_rating || ' out of 5'),
    '/reviews'
  );
  return new_id;
end;
$$;

revoke all on function public.submit_tenancy_review(uuid, integer, text) from public, anon;
grant execute on function public.submit_tenancy_review(uuid, integer, text) to authenticated;
grant execute on function public.tenancy_reviewable(uuid) to authenticated;

create or replace function public.my_reviewable()
returns table(kind text, ref_id uuid, business_id uuid, business_name text, label text, happened_at timestamp with time zone)
language sql
stable
security definer
set search_path = public
as $$
  select 'order', o.id, o.business_id, b.display_name, 'Order of ' || to_char(o.created_at, 'DD Mon'), o.created_at
  from public.food_orders o join public.business_profiles b on b.id = o.business_id
  where o.student_id = auth.uid() and o.status in ('completed', 'collected')
    and not exists (select 1 from public.business_reviews r where r.food_order_id = o.id and r.student_id = o.student_id)
  union all
  select 'inspection', i.id, b.id, b.display_name, 'Viewing of ' || u.title, coalesce(i.preferred_at, i.created_at)
  from public.inspection_requests i
  join public.property_units u on u.id = i.unit_id
  join public.properties p on p.id = u.property_id
  join public.business_profiles b on b.id = p.business_id
  where i.student_id = auth.uid()
    and (i.status = 'completed' or (i.status = 'accepted' and i.preferred_at < now()))
    and not exists (select 1 from public.business_reviews r where r.inspection_request_id = i.id and r.student_id = i.student_id)
  union all
  select 'enquiry', e.id, e.business_id, b.display_name, coalesce(e.subject, 'Enquiry'), e.created_at
  from public.listing_enquiries e join public.business_profiles b on b.id = e.business_id
  where e.student_id = auth.uid() and e.status = 'resolved'
    and not exists (select 1 from public.business_reviews r where r.enquiry_id = e.id and r.student_id = e.student_id)
  union all
  select 'tenancy', t.id, t.business_id, b.display_name, 'Your stay at ' || coalesce(u.title, 'your room'),
         coalesce(t.end_date::timestamptz, t.created_at)
  from public.tenancies t
  join public.business_profiles b on b.id = t.business_id
  left join public.property_units u on u.id = t.unit_id
  where t.student_id = auth.uid()
    and (t.status = 'ended' or (t.status = 'active' and t.end_date is not null and t.end_date < current_date))
    and not exists (select 1 from public.business_reviews r where r.tenancy_id = t.id and r.student_id = t.student_id)
  order by 6 desc;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard counters: open repairs, and money only for the owner.
-- ---------------------------------------------------------------------------

create or replace function public.business_today(p_business uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b public.business_profiles;
  day_start timestamptz := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  is_owner boolean := public.is_business_owner(p_business);
begin
  if not public.can_operate_business(p_business) then raise exception 'Not allowed'; end if;
  select * into b from public.business_profiles where id = p_business;
  return jsonb_build_object(
    -- Portal dashboard
    'role', coalesce(public.business_role(p_business), case when is_owner then 'owner' end),
    'orders_today', (select count(*) from public.food_orders o where o.business_id = p_business and o.created_at >= day_start
                     and o.status not in ('declined', 'cancelled', 'payment_failed', 'expired')),
    'revenue_today', coalesce((select sum(o.total) from public.food_orders o where o.business_id = p_business and o.created_at >= day_start
                     and o.status in ('completed', 'collected')), 0),
    'new_orders', (select count(*) from public.food_orders o where o.business_id = p_business and o.status = 'placed'),
    'in_kitchen', (select count(*) from public.food_orders o where o.business_id = p_business and o.status in ('accepted', 'preparing')),
    'open_enquiries', (select count(*) from public.listing_enquiries q where q.business_id = p_business and q.status = 'open'),
    'viewings_pending', (select count(*) from public.inspection_requests r where public.business_of_unit(r.unit_id) = p_business and r.status = 'requested'),
    'viewings_today', (select count(*) from public.inspection_requests r where public.business_of_unit(r.unit_id) = p_business and r.status = 'accepted'
                       and r.preferred_at >= day_start and r.preferred_at < day_start + interval '1 day'),
    'rent_due_soon', (select count(*) from public.tenancies t where t.business_id = p_business and t.status = 'active' and t.next_due_on <= current_date + 7),
    'open_maintenance', (select count(*) from public.maintenance_requests m where m.business_id = p_business and m.status in ('open', 'in_progress')),
    'open_reports', (select count(*) from public.reports r where r.business_id = p_business and r.status in ('open', 'reviewing') and r.business_response is null),
    'rating', (select jsonb_build_object('avg', round(avg(rating)::numeric, 1), 'count', count(*)) from public.business_reviews where business_id = p_business and not is_hidden),
    -- Business app
    'business_id', b.id,
    'name', b.display_name,
    'type', b.business_type::text,
    'accepting_orders', b.accepting_orders,
    'orders_new', (select count(*) from public.food_orders o where o.business_id = p_business and o.status = 'placed'),
    'orders_active', (select count(*) from public.food_orders o where o.business_id = p_business and o.status in ('accepted', 'preparing', 'ready')),
    'balance', case when is_owner then public._business_balance(p_business) end,
    'pending', case when is_owner then public.business_pending(p_business) end,
    'live_sessions', (select count(*) from public.room_sessions s join public.rooms r on r.id = s.room_id where r.business_id = p_business and s.status = 'live'),
    'next_sessions', coalesce((select jsonb_agg(x) from (
        select jsonb_build_object('id', s.id, 'room', r.title, 'title', s.title, 'starts_at', s.scheduled_at, 'mode', s.mode) x
          from public.room_sessions s join public.rooms r on r.id = s.room_id
         where r.business_id = p_business and s.status = 'scheduled' and s.scheduled_at > now()
         order by s.scheduled_at limit 5) q), '[]'::jsonb),
    'unread_alerts', (select count(*) from public.notifications n where n.user_id = auth.uid() and n.app_audience in ('business', 'all') and not n.is_read)
  );
end;
$$;
