-- The exact address of a property is only for its team, staff, and students with a
-- confirmed viewing or a tenancy there. Published properties are readable by everyone,
-- so the column is withheld from direct reads and served through these functions.

revoke select on public.properties from anon, authenticated;
-- New columns on properties must be added to this grant to be readable by the apps.
grant select (id, business_id, campus_id, area_id, title, description, address_public, lat, lng,
              verification_label, is_published, is_official_hostel, availability_checked_at,
              created_at, updated_at)
  on public.properties to authenticated;

create or replace function public.can_see_private_address(p_property uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    public.is_staff()
    or exists (select 1 from public.properties p where p.id = p_property and public.can_operate_business(p.business_id))
    or exists (
      select 1 from public.inspection_requests i
        join public.property_units u on u.id = i.unit_id
       where u.property_id = p_property and i.student_id = auth.uid()
         and i.status in ('accepted', 'rescheduled', 'completed'))
    or exists (
      select 1 from public.tenancies t
        join public.property_units u on u.id = t.unit_id
       where u.property_id = p_property and t.student_id = auth.uid()
         and t.status in ('upcoming', 'active'))
  );
$$;

create or replace function public.property_private_address(p_property uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.address_private from public.properties p
   where p.id = p_property and public.can_see_private_address(p_property);
$$;

-- Exact addresses for the caller's confirmed viewings, keyed by viewing id.
create or replace function public.my_viewing_addresses()
returns table (inspection_id uuid, address text)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, p.address_private
    from public.inspection_requests i
    join public.property_units u on u.id = i.unit_id
    join public.properties p on p.id = u.property_id
   where i.student_id = auth.uid()
     and i.status in ('accepted', 'rescheduled', 'completed')
     and nullif(trim(p.address_private), '') is not null;
$$;

revoke all on function public.can_see_private_address(uuid) from public, anon;
revoke all on function public.property_private_address(uuid) from public, anon;
revoke all on function public.my_viewing_addresses() from public, anon;
grant execute on function public.can_see_private_address(uuid) to authenticated, service_role;
grant execute on function public.property_private_address(uuid) to authenticated, service_role;
grant execute on function public.my_viewing_addresses() to authenticated, service_role;
